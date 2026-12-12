// res.renderPage(view, locals, { layout }) renders a slice's view inside one of
// the shared layouts; req.flash() queues one-time toast messages.
import type { RequestHandler } from 'express';
import config from '../config';
import { viewHelpers } from '../view/helpers';
import type { FlashType } from '../augment';

const LAYOUTS = {
  public: 'shared/views/layouts/public',
  staff: 'shared/views/layouts/staff',
  bare: 'shared/views/layouts/bare',
} as const;

export const renderSupport: RequestHandler = (req, res, next) => {
  res.locals.h = viewHelpers;
  res.locals.currentPath = req.path;
  res.locals.appUrl = config.appUrl;
  res.locals.currentUser = res.locals.currentUser ?? null;

  res.renderPage = (view, locals = {}, { layout = 'public' } = {}) => {
    res.render(view, locals, (err, body) => {
      if (err) return next(err);
      res.render(LAYOUTS[layout], { ...locals, body }, (layoutErr, html) => {
        if (layoutErr) return next(layoutErr);
        res.send(html);
      });
    });
  };

  req.flash = (type: FlashType, message: string) => {
    req.session.flash = [...(req.session.flash ?? []), { type, message }];
  };
  // Taken only when a layout actually renders, so API calls don't swallow them.
  res.locals.takeFlashes = () => {
    const list = req.session?.flash ?? [];
    if (req.session?.flash) delete req.session.flash;
    return list;
  };
  next();
};
