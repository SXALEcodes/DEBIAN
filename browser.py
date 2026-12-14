#!/usr/bin/env python3
"""Omni Browser: a tiny, bare-bones browser on WebKitGTK.
Light mode (default): JavaScript and images off = much less memory. Toggle them on when a site needs it."""
import os, sys
os.environ.setdefault('WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS', '1')  # no user namespaces in containers
os.environ.setdefault('WEBKIT_DISABLE_COMPOSITING_MODE', '1')           # software rendering, no GPU here
import gi
gi.require_version('Gtk', '3.0')
try:
    gi.require_version('WebKit2', '4.1')
except ValueError:
    gi.require_version('WebKit2', '4.0')
from gi.repository import Gtk, WebKit2
from urllib.parse import quote_plus

HOME = 'https://html.duckduckgo.com/html/'

class Browser(Gtk.Window):
    def __init__(self, start=None):
        super().__init__(title='Omni Browser')
        self.set_default_size(1000, 640)
        ctx = WebKit2.WebContext.get_default()
        try: ctx.set_cache_model(WebKit2.CacheModel.DOCUMENT_VIEWER)
        except Exception: pass
        self.view = WebKit2.WebView.new_with_context(ctx)
        st = self.view.get_settings()
        st.set_enable_javascript(False)
        st.set_auto_load_images(False)
        for name, val in [('enable_page_cache', False), ('enable_webgl', False), ('enable_media_stream', False),
                          ('enable_smooth_scrolling', False), ('enable_developer_extras', False)]:
            try: getattr(st, 'set_' + name)(val)
            except Exception: pass
        try: st.set_hardware_acceleration_policy(WebKit2.HardwareAccelerationPolicy.NEVER)
        except Exception: pass

        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        bar = Gtk.Box(spacing=4); bar.set_border_width(4)
        def btn(label, cb):
            b = Gtk.Button(label=label); b.connect('clicked', cb); bar.pack_start(b, False, False, 0); return b
        btn('◀', lambda *_: self.view.go_back())
        btn('▶', lambda *_: self.view.go_forward())
        btn('⟳', lambda *_: self.view.reload())
        btn('⌂', lambda *_: self.go(HOME))
        self.entry = Gtk.Entry(); self.entry.set_placeholder_text('Search or enter address')
        self.entry.connect('activate', lambda e: self.go(e.get_text()))
        bar.pack_start(self.entry, True, True, 0)
        self.js = Gtk.CheckButton(label='JavaScript'); self.js.connect('toggled', self.on_js); bar.pack_start(self.js, False, False, 0)
        self.img = Gtk.CheckButton(label='Images'); self.img.connect('toggled', self.on_img); bar.pack_start(self.img, False, False, 0)
        box.pack_start(bar, False, False, 0)
        sw = Gtk.ScrolledWindow(); sw.add(self.view); box.pack_start(sw, True, True, 0)
        self.add(box)

        self.view.connect('notify::uri', lambda v, _: self.entry.set_text(v.get_uri() or ''))
        self.view.connect('notify::title', lambda v, _: self.set_title((v.get_title() or 'Omni Browser') + ' - Omni Browser'))
        self.view.connect('notify::estimated-load-progress', self.on_progress)
        self.view.connect('decide-policy', self.on_policy)
        self.connect('destroy', Gtk.main_quit)
        self.show_all()
        self.go(start or HOME)

    def go(self, text):
        text = (text or '').strip()
        if not text: return
        if text.startswith(('http://', 'https://', 'file://')): url = text
        elif ' ' not in text and '.' in text: url = 'https://' + text
        else:
            js = self.view.get_settings().get_enable_javascript()
            url = ('https://duckduckgo.com/?q=' if js else HOME + '?q=') + quote_plus(text)
        self.view.load_uri(url)

    def on_js(self, b):
        self.view.get_settings().set_enable_javascript(b.get_active()); self.view.reload()
    def on_img(self, b):
        self.view.get_settings().set_auto_load_images(b.get_active()); self.view.reload()
    def on_progress(self, v, _):
        p = v.get_estimated_load_progress()
        self.entry.set_progress_fraction(p if p < 1 else 0)
    def on_policy(self, view, decision, dtype):
        if dtype == WebKit2.PolicyDecisionType.NEW_WINDOW_ACTION:  # keep everything in one tab to save memory
            uri = decision.get_navigation_action().get_request().get_uri()
            decision.ignore(); view.load_uri(uri); return True
        return False

if __name__ == '__main__':
    Browser(sys.argv[1] if len(sys.argv) > 1 else None)
    Gtk.main()
