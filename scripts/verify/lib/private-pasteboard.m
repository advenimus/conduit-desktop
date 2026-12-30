// Loaded into a test app with DYLD_INSERT_LIBRARIES: asking macOS for the general pasteboard answers
// with the one named in CV_PASTEBOARD, so nothing the app copies or reads is the person's clipboard.

#import <AppKit/AppKit.h>
#import <objc/runtime.h>

static NSString *ownName;
static id (*named)(id, SEL, NSString *);

static id ownGeneralPasteboard(id self, SEL _cmd) {
  return named(self, @selector(pasteboardWithName:), ownName);
}

static id namedPasteboard(id self, SEL _cmd, NSString *name) {
  return named(self, _cmd, [name isEqualToString:NSPasteboardNameGeneral] ? ownName : name);
}

__attribute__((constructor)) static void install(void) {
  const char *wanted = getenv("CV_PASTEBOARD");
  if (wanted == NULL) return;
  ownName = [[NSString alloc] initWithUTF8String:wanted];
  Method byName = class_getClassMethod(NSPasteboard.class, @selector(pasteboardWithName:));
  named = (id (*)(id, SEL, NSString *))method_setImplementation(byName, (IMP)namedPasteboard);
  method_setImplementation(class_getClassMethod(NSPasteboard.class, @selector(generalPasteboard)), (IMP)ownGeneralPasteboard);
}
