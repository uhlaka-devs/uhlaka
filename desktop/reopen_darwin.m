#import <Cocoa/Cocoa.h>

extern void uhlakaReopened(void);
void uhlakaOnReopen(void);

@interface UhlakaReopen : NSObject
@end

@implementation UhlakaReopen
- (void)reopened:(NSAppleEventDescriptor *)event withReply:(NSAppleEventDescriptor *)reply {
  uhlakaReopened();
}
@end

static UhlakaReopen *handler;

void uhlakaOnReopen(void) {
  dispatch_async(dispatch_get_main_queue(), ^{
    handler = [UhlakaReopen new];
    [[NSAppleEventManager sharedAppleEventManager] setEventHandler:handler
                                                       andSelector:@selector(reopened:withReply:)
                                                     forEventClass:kCoreEventClass
                                                        andEventID:kAEReopenApplication];
  });
}
