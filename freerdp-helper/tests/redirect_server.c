/* Test RDP server on 127.0.0.1. The first connection shows one certificate and redirects the client to the
 * same address, naming a second certificate to expect. Later connections show the second one.
 *
 * redirect_server connecting|open: redirect before the session opens, as a connection broker does, or after. */

#include <arpa/inet.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include <freerdp/constants.h>
#include <freerdp/crypto/certificate.h>
#include <freerdp/crypto/privatekey.h>
#include <freerdp/freerdp.h>
#include <freerdp/peer.h>
#include <freerdp/redirection.h>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/rsa.h>
#include <openssl/x509.h>
#include <winpr/ssl.h>
#include <winpr/stream.h>
#include <winpr/synch.h>

#define CERT_ELEMENT 32
#define CERT_ENCODING_DER 1
#define MAX_EVENTS 32
#define MAX_RUN_SECONDS 60
#define ONE_DAY_SECONDS 86400
#define PEM_SIZE 8192

typedef struct {
    char key[PEM_SIZE];
    char cert[PEM_SIZE];
} Identity;

static Identity s_first;
static Identity s_second;
static int s_connection = 0;
static bool s_redirect_while_connecting = false;

static void say(const char *what) {
    printf("%s %d\n", what, s_connection);
    fflush(stdout);
}

static bool read_pem(BIO *bio, char *out) {
    const int length = BIO_read(bio, out, PEM_SIZE - 1);
    if (length <= 0) return false;
    out[length] = '\0';
    return true;
}

static bool make_identity(Identity *identity, const char *name) {
    EVP_PKEY *key = EVP_RSA_gen(2048);
    X509 *cert = X509_new();
    BIO *key_pem = BIO_new(BIO_s_mem());
    BIO *cert_pem = BIO_new(BIO_s_mem());
    bool ok = false;

    if (key && cert && key_pem && cert_pem) {
        X509_NAME *subject = X509_get_subject_name(cert);
        ok = ASN1_INTEGER_set(X509_get_serialNumber(cert), 1) == 1 &&
             X509_gmtime_adj(X509_getm_notBefore(cert), 0) != NULL &&
             X509_gmtime_adj(X509_getm_notAfter(cert), ONE_DAY_SECONDS) != NULL &&
             X509_NAME_add_entry_by_txt(subject, "CN", MBSTRING_ASC, (const unsigned char *)name, -1, -1, 0) == 1 &&
             X509_set_issuer_name(cert, subject) == 1 && X509_set_pubkey(cert, key) == 1 &&
             X509_sign(cert, key, EVP_sha256()) > 0 &&
             PEM_write_bio_PrivateKey(key_pem, key, NULL, NULL, 0, NULL, NULL) == 1 &&
             PEM_write_bio_X509(cert_pem, cert) == 1 && read_pem(key_pem, identity->key) &&
             read_pem(cert_pem, identity->cert);
    }
    BIO_free(cert_pem);
    BIO_free(key_pem);
    X509_free(cert);
    EVP_PKEY_free(key);
    return ok;
}

static BOOL send_redirect(freerdp_peer *peer) {
    size_t der_length = 0;
    rdpCertificate *cert = freerdp_certificate_new_from_pem(s_second.cert);
    BYTE *der = cert ? freerdp_certificate_get_der(cert, &der_length) : NULL;
    wStream *element = der ? Stream_New(NULL, der_length + 12) : NULL;
    rdpRedirection *redirection = redirection_new();
    UINT32 invalid = 0;
    BOOL ok = FALSE;

    if (element && redirection) {
        Stream_Write_UINT32(element, CERT_ELEMENT);
        Stream_Write_UINT32(element, CERT_ENCODING_DER);
        Stream_Write_UINT32(element, (UINT32)der_length);
        Stream_Write(element, der, der_length);
        ok = redirection_set_flags(redirection, LB_TARGET_NET_ADDRESS | LB_TARGET_CERTIFICATE) &&
             redirection_set_session_id(redirection, 1) &&
             redirection_set_string_option(redirection, LB_TARGET_NET_ADDRESS, "127.0.0.1") &&
             redirection_set_byte_option(redirection, LB_TARGET_CERTIFICATE, Stream_Buffer(element),
                                         Stream_GetPosition(element)) &&
             redirection_settings_are_valid(redirection, &invalid) &&
             peer->SendServerRedirection(peer, redirection);
    }
    redirection_free(redirection);
    Stream_Free(element, TRUE);
    free(der);
    freerdp_certificate_free(cert);
    return ok;
}

static void redirect(freerdp_peer *peer) {
    say(send_redirect(peer) ? "redirected" : "redirect-failed");
}

/* Called when the client is signed in and the session is about to open. FALSE ends this connection. */
static BOOL on_capabilities(freerdp_peer *peer) {
    if (s_connection > 1 || !s_redirect_while_connecting) return TRUE;
    redirect(peer);
    return FALSE;
}

static BOOL on_post_connect(freerdp_peer *peer) {
    (void)peer;
    return TRUE;
}

static BOOL on_activate(freerdp_peer *peer) {
    static BOOL redirected = FALSE;
    if (s_connection > 1) {
        say("session-open");
    } else if (!redirected) {
        redirected = TRUE;
        redirect(peer);
    }
    return TRUE;
}

static BOOL configure(freerdp_peer *peer) {
    rdpSettings *settings = peer->context->settings;
    const Identity *identity = s_connection == 1 ? &s_first : &s_second;
    return freerdp_settings_set_pointer_len(settings, FreeRDP_RdpServerRsaKey,
                                            freerdp_key_new_from_pem(identity->key), 1) &&
           freerdp_settings_set_pointer_len(settings, FreeRDP_RdpServerCertificate,
                                            freerdp_certificate_new_from_pem(identity->cert), 1) &&
           freerdp_settings_set_bool(settings, FreeRDP_RdpSecurity, FALSE) &&
           freerdp_settings_set_bool(settings, FreeRDP_NlaSecurity, FALSE) &&
           freerdp_settings_set_bool(settings, FreeRDP_ExtSecurity, FALSE) &&
           freerdp_settings_set_bool(settings, FreeRDP_TlsSecurity, TRUE);
}

static void serve(int fd) {
    freerdp_peer *peer = freerdp_peer_new(fd);
    if (!peer || !freerdp_peer_context_new(peer) || !configure(peer)) {
        say("setup-failed");
        exit(1);
    }
    peer->Capabilities = on_capabilities;
    peer->PostConnect = on_post_connect;
    peer->Activate = on_activate;
    say("connection");
    if (peer->Initialize(peer)) {
        for (;;) {
            HANDLE events[MAX_EVENTS];
            const DWORD count = peer->GetEventHandles(peer, events, MAX_EVENTS);
            if (count == 0) break;
            (void)WaitForMultipleObjects(count, events, FALSE, 1000);
            if (!peer->CheckFileDescriptor(peer)) break;
        }
    }
    say("closed");
    peer->Disconnect(peer);
    freerdp_peer_context_free(peer);
    freerdp_peer_free(peer);
}

int main(int argc, char **argv) {
    struct sockaddr_in address = {.sin_family = AF_INET, .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    socklen_t length = sizeof(address);
    const int listener = socket(AF_INET, SOCK_STREAM, 0);

    s_redirect_while_connecting = argc > 1 && strcmp(argv[1], "connecting") == 0;
    winpr_InitializeSSL(WINPR_SSL_INIT_DEFAULT);
    if (!make_identity(&s_first, "first") || !make_identity(&s_second, "second")) {
        say("setup-failed");
        return 1;
    }
    if (listener < 0 || bind(listener, (struct sockaddr *)&address, length) != 0 || listen(listener, 4) != 0 ||
        getsockname(listener, (struct sockaddr *)&address, &length) != 0) {
        perror("listen");
        return 1;
    }
    alarm(MAX_RUN_SECONDS);
    printf("port %d\n", ntohs(address.sin_port));
    fflush(stdout);
    for (;;) {
        const int fd = accept(listener, NULL, NULL);
        if (fd < 0) return 1;
        s_connection++;
        serve(fd);
    }
}
