import { ReactNode, useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { 
  Activity, 
  BarChart2, 
  Settings, 
  TerminalSquare, 
  ListOrdered,
  Server,
  Signal,
  Power,
  PowerOff,
  User,
  Menu,
  X
} from "lucide-react";
import { useGetConfig, getGetConfigQueryKey, useHealthCheck, getHealthCheckQueryKey, useGetAccount, getGetAccountQueryKey } from "@workspace/api-client-react";

export function Layout({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const { data: config } = useGetConfig({
    query: {
      queryKey: getGetConfigQueryKey(),
      refetchInterval: 10000,
    }
  });

  const { data: health } = useHealthCheck({
    query: {
      queryKey: getHealthCheckQueryKey(),
      refetchInterval: 15000,
    }
  });

  const { data: account } = useGetAccount({
    query: {
      queryKey: getGetAccountQueryKey(),
      refetchInterval: 30000,
    }
  });

  useEffect(() => {
    document.documentElement.classList.add("dark");
  }, []);

  // Close sidebar on route change (mobile)
  useEffect(() => {
    setSidebarOpen(false);
  }, [location]);

  const navItems = [
    { href: "/", label: "Dashboard", icon: BarChart2 },
    { href: "/orders", label: "Orders", icon: ListOrdered },
    { href: "/test", label: "Execute", icon: TerminalSquare },
    { href: "/config", label: "Config", icon: Settings },
    { href: "/logs", label: "Logs", icon: Activity },
  ];

  const botEnabled = config?.enabled ?? false;
  const isConnected = health?.status === "ok";

  const SidebarContent = () => (
    <>
      <div>
        <div className="h-16 flex items-center px-6 border-b border-border">
          <div className="flex items-center gap-2 text-primary font-bold text-lg tracking-tight">
            <Server className="h-5 w-5" />
            <span>DECLANCAPITAL</span>
            <span className="text-muted-foreground text-xs ml-1 font-mono uppercase tracking-widest font-normal">FX</span>
          </div>
        </div>
        
        <nav className="p-4 space-y-1">
          {navItems.map((item) => {
            const isActive = location === item.href;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                  isActive 
                    ? "bg-secondary text-foreground" 
                    : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                }`}
              >
                <Icon className={`h-4 w-4 ${isActive ? "text-primary" : ""}`} />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>

      <div>
        <div className="p-4 border-t border-border flex items-center gap-3">
          <div className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 ${account?.authenticated ? "bg-success/10 text-success" : "bg-primary/10 text-primary"}`}>
            <User className="h-4 w-4" />
          </div>
          <div className="overflow-hidden">
            <div className="text-sm font-medium truncate">{account?.username || "Trader"}</div>
            <div className="text-xs text-muted-foreground font-mono truncate">
              {account?.authenticated && account.balance != null
                ? `$${account.balance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                : "Not Authenticated"}
            </div>
          </div>
        </div>
        
        <div className="p-4 border-t border-border">
          <div className="bg-card border border-border rounded-lg p-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">System Status</span>
              <Signal className="h-3 w-3 text-muted-foreground" />
            </div>
            <div className="flex items-center gap-2">
              <div className={`flex items-center justify-center h-8 w-8 rounded-md bg-background border border-border ${botEnabled ? 'text-success' : 'text-muted-foreground'}`}>
                {botEnabled ? <Power className="h-4 w-4" /> : <PowerOff className="h-4 w-4" />}
              </div>
              <div>
                <div className={`text-sm font-bold ${botEnabled ? 'text-success' : 'text-muted-foreground'}`}>
                  {botEnabled ? 'BOT ACTIVE' : 'BOT OFFLINE'}
                </div>
                <div className="text-xs text-muted-foreground font-mono">
                  {botEnabled ? 'Listening for alerts' : 'Execution paused'}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );

  return (
    <div className="flex h-screen w-full bg-background text-foreground overflow-hidden font-sans selection:bg-primary selection:text-primary-foreground">
      
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex w-64 border-r border-border bg-sidebar flex-col justify-between shrink-0">
        <SidebarContent />
      </aside>

      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Mobile Sidebar Drawer */}
      <aside
        className={`fixed top-0 left-0 h-full w-72 z-50 bg-sidebar border-r border-border flex flex-col justify-between transition-transform duration-300 md:hidden ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="absolute top-4 right-4">
          <button
            onClick={() => setSidebarOpen(false)}
            className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/50 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <SidebarContent />
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col h-full overflow-hidden bg-background min-w-0">
        {/* Header */}
        <header className="h-14 md:h-16 border-b border-border flex items-center px-4 md:px-8 shrink-0 bg-background/80 backdrop-blur-sm z-10 gap-3">
          {/* Hamburger - mobile only */}
          <button
            className="md:hidden p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/50 transition-colors"
            onClick={() => setSidebarOpen(true)}
          >
            <Menu className="h-5 w-5" />
          </button>

          {/* Logo - mobile only (sidebar hidden) */}
          <div className="md:hidden flex items-center gap-1.5 text-primary font-bold text-sm tracking-tight">
            <Server className="h-4 w-4" />
            <span>DECLANCAPITAL</span>
            <span className="text-muted-foreground text-[10px] font-mono uppercase tracking-widest font-normal">FX</span>
          </div>

          <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground font-mono">
            <span className={`w-2 h-2 rounded-full shrink-0 ${isConnected ? 'bg-success animate-pulse' : 'bg-destructive'}`}></span>
            <span className="hidden sm:inline">{isConnected ? 'SYSTEM_LIVE_CONNECTION' : 'CONNECTION_ERROR'}</span>
            <span className="sm:hidden">{isConnected ? 'LIVE' : 'ERROR'}</span>
          </div>
        </header>

        {/* Page Content */}
        <div className="flex-1 overflow-auto p-4 md:p-8 pb-20 md:pb-8">
          <div className="max-w-6xl mx-auto">
            {children}
          </div>
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 md:hidden bg-sidebar border-t border-border">
        <div className="flex items-center justify-around h-16 px-2">
          {navItems.map((item) => {
            const isActive = location === item.href;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex flex-col items-center gap-1 px-3 py-2 rounded-md transition-colors min-w-0 ${
                  isActive ? "text-primary" : "text-muted-foreground"
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span className="text-[10px] font-medium truncate">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
