/* Which RDP security layers a connection offers. TLS always is and legacy RDP security never is, with NLA on
 * or off: legacy security has no server certificate, so answering with it would skip the certificate check.
 * NLA runs inside TLS. */

#ifndef SECURITY_LAYERS_H
#define SECURITY_LAYERS_H

#include <stdbool.h>

typedef struct {
    bool nla;
    bool tls;
    bool rdp;
} SecurityLayers;

SecurityLayers security_layers_for(bool enable_nla);

#endif /* SECURITY_LAYERS_H */
