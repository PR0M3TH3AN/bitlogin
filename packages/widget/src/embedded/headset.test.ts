import { describe, expect, it } from "vitest";
import { approvalWindowFeatures, inHeadsetBrowser } from "./headset.js";

describe("a headset's browser", () => {
  it("is BitBrowser, Wolvic, the Quest's own browser, or Pico's", () => {
    // BitBrowser keeps Wolvic's token and adds its own (BitBrowser's patches/wolvic/0012).
    expect(inHeadsetBrowser("Mozilla/5.0 (Linux; Android 12; Quest 3S) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile VR Safari/537.36 Wolvic/1.8 BitBrowser/0.4.0")).toBe(true);
    expect(inHeadsetBrowser("Mozilla/5.0 (Linux; Android 10; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/36.0.0 Chrome/132.0 VR Safari/537.36")).toBe(true);
    expect(inHeadsetBrowser("Mozilla/5.0 (X11; Linux x86_64; Quest) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0 Safari/537.36")).toBe(true);
    expect(inHeadsetBrowser("Mozilla/5.0 (Linux; Android 10; Pico 4) AppleWebKit/537.36 (KHTML, like Gecko) PicoBrowser/3.3 Chrome/105.0 VR Safari/537.36")).toBe(true);
  });

  it("requests a wide approval window only for a headset", () => {
    expect(approvalWindowFeatures("Wolvic/1.8 BitBrowser/0.4.0")).toBe("popup,width=1140,height=760");
    expect(approvalWindowFeatures("Mozilla/5.0 Chrome/134.0")).toBe("popup,width=480,height=760");
  });

  it("tells BitBrowser in a headset from BitBrowser on a computer by Wolvic's name beside it", () => {
    expect(inHeadsetBrowser("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 Mobile VR BitBrowser/1.5-2026-12-24-inroom Wolvic/1.5-2026-12-24-inroom")).toBe(true);
    // A headset that asked for the desktop site.
    expect(inHeadsetBrowser("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 BitBrowser/1.5-2026-12-24-inroom Wolvic/1.5-2026-12-24-inroom")).toBe(true);
    for (const computer of ["Windows NT 10.0; Win64; x64", "X11; Linux x86_64"])
      expect(inHeadsetBrowser(`Mozilla/5.0 (${computer}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/162.0.0.0 Safari/537.36 BitBrowser/2.0-2027-03-01`)).toBe(false);
  });

  it("is not a desk's or a phone's", () => {
    expect(inHeadsetBrowser("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36")).toBe(false);
    expect(inHeadsetBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")).toBe(false);
    expect(inHeadsetBrowser("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0 Mobile Safari/537.36")).toBe(false);
    expect(inHeadsetBrowser("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:134.0) Gecko/20100101 Firefox/134.0 QuestionMark/1")).toBe(false);
  });
});
