package com.taskautomator;

import android.os.Bundle;
import android.view.WindowManager;

/**
 * The Music Finder download runs in here: the same engine screen as always (BrowserActivity, nothing changed in it),
 * but see-through and out of the way. The window lets every touch and key go to the player underneath, so you
 * can keep scrolling, tapping, typing and pressing Back while a song downloads.
 * (Task Automator's own screens keep using the normal BrowserActivity.)
 */
public class BrowserRunActivity extends BrowserActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE);
        super.onCreate(savedInstanceState);
    }
}
