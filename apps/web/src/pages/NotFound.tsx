import { useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { useI18n } from '../i18n';

const NotFound = () => {
  const location = useLocation();
  const { text } = useI18n();

  useEffect(() => {
    console.error(
      '404 Error: User attempted to access non-existent route:',
      location.pathname
    );
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted">
      <div className="text-center">
        <h1 className="mb-4 text-4xl font-bold">404</h1>
        <p className="mb-4 text-xl text-muted-foreground">
          {text('Oops! Page not found', '抱歉，找不到该页面')}
        </p>
        <a href="/" className="text-primary underline hover:text-primary/90">
          {text('Return to Home', '返回首页')}
        </a>
      </div>
    </div>
  );
};

export default NotFound;
