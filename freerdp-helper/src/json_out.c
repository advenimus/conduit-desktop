/* JSON payload builders for helper to Electron messages. */

#include "json_out.h"
#include "cjson/cJSON.h"

#include <stddef.h>

static char *print_and_delete(cJSON *root) {
    char *json = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    return json;
}

char *json_build_error(const char *message, uint32_t code) {
    return json_build_error_phase(message, code, NULL);
}

char *json_build_error_phase(const char *message, uint32_t code, const char *phase) {
    cJSON *root = cJSON_CreateObject();
    if (!root) return NULL;

    if (!cJSON_AddStringToObject(root, "message", message ? message : "Unknown error") ||
        (code != 0 && !cJSON_AddNumberToObject(root, "code", (double)code)) ||
        (phase && !cJSON_AddStringToObject(root, "phase", phase))) {
        cJSON_Delete(root);
        return NULL;
    }
    return print_and_delete(root);
}

static bool add_text(cJSON *root, const char *key, const char *value) {
    return cJSON_AddStringToObject(root, key, value ? value : "") != NULL;
}

char *json_build_cert_request(const CertRequest *req) {
    cJSON *root = cJSON_CreateObject();
    if (!root) return NULL;

    if (!cJSON_AddNumberToObject(root, "id", req->id) ||
        !add_text(root, "host", req->host) ||
        !cJSON_AddNumberToObject(root, "port", req->port) ||
        !cJSON_AddStringToObject(root, "hop", req->gateway ? "gateway" : "target") ||
        !cJSON_AddBoolToObject(root, "mismatch", req->mismatch) ||
        !cJSON_AddBoolToObject(root, "changed", req->changed) ||
        !add_text(root, "commonName", req->common_name) ||
        !add_text(root, "subject", req->subject) ||
        !add_text(root, "issuer", req->issuer) ||
        !add_text(root, "pem", req->pem)) {
        cJSON_Delete(root);
        return NULL;
    }
    return print_and_delete(root);
}

const char *connect_error_phase(bool gateway_enabled, bool target_reached) {
    if (!gateway_enabled) return NULL;
    return target_reached ? "target" : "gateway";
}

char *json_build_disconnected(const char *error, uint32_t error_info) {
    cJSON *root = cJSON_CreateObject();
    if (!root) return NULL;

    cJSON *item = error ? cJSON_AddStringToObject(root, "error", error)
                        : cJSON_AddNullToObject(root, "error");
    if (!item || (error_info != 0 && !cJSON_AddNumberToObject(root, "errorInfo", (double)error_info))) {
        cJSON_Delete(root);
        return NULL;
    }
    return print_and_delete(root);
}

void json_out_free(char *json) {
    if (json) cJSON_free(json);
}
