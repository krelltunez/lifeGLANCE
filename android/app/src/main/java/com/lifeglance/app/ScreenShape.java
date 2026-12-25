package com.lifeglance.app;

/** The shape of a screen, whichever way up it is held. */
final class ScreenShape {

    // The same line as TURN_DEVICE_QUERY in src/utils/viewport.js, which shows
    // the "rotate your device" page from 1.6 up: a screen let through here must
    // never meet that page, and one held to landscape never needs it.
    private static final double PHONE_MIN_RATIO = 1.6;

    private ScreenShape() {}

    /** True for a screen that gains nothing by turning: long side under 1.6 times the short. */
    static boolean isNearSquare(int width, int height) {
        int shortSide = Math.min(width, height);
        int longSide  = Math.max(width, height);
        return shortSide > 0 && longSide < shortSide * PHONE_MIN_RATIO;
    }
}
