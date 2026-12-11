# Sourced by the macOS build scripts. Shipped helpers have required macOS 14.0
# since they were built on the macos-14 runner with no explicit target; pin it
# so newer runners and local machines do not raise the floor.
export MACOSX_DEPLOYMENT_TARGET="14.0"
