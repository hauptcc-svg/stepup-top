import { ReactNode, useEffect } from "react";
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
  User
} from "lucide-react";
import { useGetConfig, getGetConfigQueryKey, useHealthCheck, getHealthCheckQueryKey, useGetAccount, getGetAccountQueryKey } from "@workspace/api-client-react";

export function Layout({ children }: { children: ReactNode }) {
  const [location] = useLocation();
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

  // Force dark mode on document body
  useEffect(() => {
    document.documentElement.classList.add("dark");
  }, []);

  const navItems = [
    { href: "/", label: "Dashboard", icon: BarChart2 },
    { href: "/orders", label: "Orders", icon: ListOrdered },
    { href: "/test", label: "Manual Execution", icon: TerminalSquare },
    { href: "/config", label: "Configuration", icon: Settings },
    { href: "/logs", label: "Activity Logs", icon: Activity },
  ];

  const botEnabled = config?.enabled ?? false;
  const isConnected = health?.status === "ok";

  return (
    <div className="flex h-screen w-full bg-background text-foreground overflow-hidden font-sans selection:bg-primary selection:text-primary-foreground">
      {/* Sidebar */}
      <aside className="w-64 border-r border-border bg-sidebar flex flex-col justify-between shrink-0">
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
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col h-full overflow-hidden bg-background">
        <header className="h-16 border-b border-border flex items-center px-8 shrink-0 bg-background/80 backdrop-blur-sm z-10">
          <div className="flex items-center gap-2 text-sm text-muted-foreground font-mono">
            <span className={`w-2 h-2 rounded-full ${isConnected ? 'bg-success animate-pulse' : 'bg-destructive'}`}></span>
            {isConnected ? 'SYSTEM_LIVE_CONNECTION' : 'CONNECTION_ERROR'}
          </div>
        </header>
        <div className="flex-1 overflow-auto p-8">
          <div className="max-w-6xl mx-auto">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
