package com.lifeglance.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ScreenShapeTest {

    @Test
    fun `near-square screens follow the device, either way up`() {
        assertTrue(ScreenShape.isNearSquare(1080, 1280))  // Clicks Communicator
        assertTrue(ScreenShape.isNearSquare(1968, 2184))  // Galaxy Z Fold 7, open
        assertTrue(ScreenShape.isNearSquare(948, 1048))   // Galaxy Z Flip 7, cover
        assertTrue(ScreenShape.isNearSquare(1280, 1080))
    }

    @Test
    fun `phones and 16 by 10 tablets stay in landscape`() {
        assertFalse(ScreenShape.isNearSquare(1080, 2520)) // Galaxy Z Fold 7, cover
        assertFalse(ScreenShape.isNearSquare(1080, 1920)) // 16:9
        assertFalse(ScreenShape.isNearSquare(1600, 2560))
        assertFalse(ScreenShape.isNearSquare(0, 0))
    }
}
