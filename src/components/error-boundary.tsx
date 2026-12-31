import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from 'antd';
import { CloseCircleOutlined } from '@ant-design/icons';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  copied: boolean;
}

/** 路由级错误边界：页面渲染异常时显示「页面出错了」+ 重试 / 复制错误信息，避免整站白屏 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, copied: false };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error, copied: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[QC] 页面渲染出错：', error, info.componentStack);
  }

  private handleReset = (): void => {
    this.setState({ error: null, copied: false });
  };

  private handleCopy = async (): Promise<void> => {
    const { error } = this.state;
    if (!error) return;
    const text = `${error.name}: ${error.message}\n${error.stack ?? ''}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        this.setState({ copied: true });
      } else {
        window.prompt('复制以下错误信息：', text);
      }
    } catch {
      window.prompt('复制以下错误信息：', text);
    }
  };

  render(): ReactNode {
    const { error, copied } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="error-screen">
        <div className="error-card" role="alert">
          <div className="error-icon" aria-hidden="true">
            <CloseCircleOutlined />
          </div>
          <h2 className="error-title">页面出错了</h2>
          <p className="error-desc">
            页面渲染时发生异常，数据仍保存在本机浏览器中。请先点击重试；若仍失败，可复制错误信息排查或导出备份。
          </p>
          <div className="error-detail">{error.message}</div>
          <div className="page-actions" style={{ justifyContent: 'center' }}>
            <Button type="primary" onClick={this.handleReset}>
              重试
            </Button>
            <Button onClick={() => void this.handleCopy()}>{copied ? '已复制' : '复制错误信息'}</Button>
            <Button onClick={() => window.location.reload()}>刷新页面</Button>
          </div>
        </div>
      </div>
    );
  }
}
