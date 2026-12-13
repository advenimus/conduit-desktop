/* Which RDP security layers a connection offers. Legacy RDP security has no server certificate to check,
 * so it is offered only when the user turned NLA off for the computer. */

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
