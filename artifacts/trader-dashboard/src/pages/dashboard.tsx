import { useGetOrderStats, useListOrders, useGetConfig, useGetAccount, getGetOrderStatsQueryKey, getListOrdersQueryKey, getGetConfigQueryKey, getGetAccountQueryKey } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Copy, Activity, ArrowUpRight, ArrowDownRight, Terminal, Wallet, ShieldCheck, ShieldX } from "lucide-react";
import { format } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

const OrderSide = { buy: "buy", sell: "sell" } as const;
const OrderStatus = { filled: "filled", rejected: "rejected", pending: "pending", cancelled: "cancelled" } as const;

export default function Dashboard() {
  const { toast } = useToast();
  const { data: stats } = useGetOrderStats({
    query: { queryKey: getGetOrderStatsQueryKey(), refetchInterval: 10000 }
  });
  const { data: orders } = useListOrders({
    query: { queryKey: getListOrdersQueryKey(), refetchInterval: 10000 }
  });
  const { data: config } = useGetConfig({
    query: { queryKey: getGetConfigQueryKey() }
  });
  const { data: account } = useGetAccount({
    query: { queryKey: getGetAccountQueryKey(), refetchInterval: 30000 }
  });

  const webhookUrl = `${window.location.origin}/api/webhook`;

  const handleCopyWebhook = () => {
    navigator.clipboard.writeText(webhookUrl);
    toast({
      title: "Copied to clipboard",
      description: "Webhook URL copied. Paste this into your TradingView alert.",
    });
  };

  const recentOrders = orders?.slice(0, 5) || [];

  const formatBalance = (bal: number | null | undefined) => {
    if (bal == null) return "—";
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(bal);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight mb-1">Dashboard</h1>
        <p className="text-muted-foreground font-mono text-sm">Live execution metrics and system overview.</p>
      </div>

      {/* Account Status Bar */}
      <Card className={`bg-card border ${account?.authenticated ? "border-success/30" : "border-destructive/30"}`}>
        <CardContent className="py-4">
          <div className="flex flex-wrap items-center gap-6">
            <div className="flex items-center gap-2">
              {account?.authenticated ? (
                <ShieldCheck className="h-5 w-5 text-success" />
              ) : (
                <ShieldX className="h-5 w-5 text-destructive" />
              )}
              <span className={`font-mono text-sm font-semibold ${account?.authenticated ? "text-success" : "text-destructive"}`}>
                {account?.authenticated ? "AUTHENTICATED" : "NOT AUTHENTICATED"}
              </span>
            </div>
            {account?.authenticated && (
              <>
                <div className="flex items-center gap-2">
                  <Wallet className="h-4 w-4 text-muted-foreground" />
                  <span className="text-2xl font-mono font-bold text-foreground">
                    {formatBalance(account.balance)}
                  </span>
                  <span className="text-xs text-muted-foreground">balance</span>
                </div>
                <div className="text-xs font-mono text-muted-foreground">
                  {account.accountName ?? account.accountId}
                </div>
                <Badge variant="outline" className={`font-mono text-[10px] uppercase ${account.canTrade ? "border-success/40 text-success" : "border-destructive/40 text-destructive"}`}>
                  {account.canTrade ? "CAN TRADE" : "TRADING DISABLED"}
                </Badge>
              </>
            )}
            {!account?.authenticated && account?.error && (
              <span className="text-xs text-muted-foreground">{account.error}</span>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card className="bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground uppercase tracking-wider">Total Orders</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-4xl font-mono font-bold">{stats?.totalOrders || 0}</div>
            <p className="text-xs text-muted-foreground mt-1">Lifetime executions</p>
          </CardContent>
        </Card>
        
        <Card className="bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground uppercase tracking-wider">Fill Rate</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-4xl font-mono font-bold text-primary">
              {stats?.totalOrders ? Math.round((stats.filledOrders / stats.totalOrders) * 100) : 0}%
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {stats?.filledOrders || 0} filled / {stats?.rejectedOrders || 0} rejected
            </p>
          </CardContent>
        </Card>

        <Card className="bg-card border-success/20">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-success uppercase tracking-wider">Buy Orders</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-2 text-success">
              <ArrowUpRight className="h-8 w-8" />
              <div className="text-4xl font-mono font-bold">{stats?.buyOrders || 0}</div>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-card border-destructive/20">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-destructive uppercase tracking-wider">Sell Orders</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-2 text-destructive">
              <ArrowDownRight className="h-8 w-8" />
              <div className="text-4xl font-mono font-bold">{stats?.sellOrders || 0}</div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <Card className="md:col-span-2 bg-card">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Recent Executions</CardTitle>
                <CardDescription>Last 5 orders placed via webhook or manual test</CardDescription>
              </div>
              <Activity className="h-4 w-4 text-muted-foreground" />
            </div>
          </CardHeader>
          <CardContent>
            {recentOrders.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground font-mono text-sm border border-dashed border-border rounded-md">
                NO_EXECUTIONS_RECORDED
              </div>
            ) : (
              <div className="space-y-4">
                {recentOrders.map((order) => (
                  <div key={order.id} className="flex items-center justify-between p-3 rounded-lg border border-border bg-background/50 hover:bg-secondary/20 transition-colors">
                    <div className="flex items-center gap-4">
                      <div className={`p-2 rounded-md ${order.side === OrderSide.buy ? 'bg-success/10 text-success' : 'bg-destructive/10 text-destructive'}`}>
                        {order.side === OrderSide.buy ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownRight className="h-4 w-4" />}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-foreground">{order.contract}</span>
                          <span className="text-xs font-mono text-muted-foreground">{order.size} contract(s)</span>
                        </div>
                        <div className="text-xs text-muted-foreground font-mono mt-1">
                          {format(new Date(order.createdAt), "MMM d, HH:mm:ss.SSS")}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <Badge variant="outline" className="font-mono text-[10px] uppercase">
                        {order.source}
                      </Badge>
                      <Badge 
                        variant="secondary" 
                        className={`font-mono text-xs uppercase ${
                          order.status === OrderStatus.filled ? "bg-success/20 text-success border-success/30" :
                          order.status === OrderStatus.rejected ? "bg-destructive/20 text-destructive border-destructive/30" :
                          "bg-warning/20 text-warning border-warning/30"
                        }`}
                      >
                        {order.status}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card className="bg-card">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Terminal className="h-5 w-5 text-primary" />
                Webhook URL
              </CardTitle>
              <CardDescription>Endpoint for TradingView alerts</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="p-3 bg-background border border-border rounded-md relative group font-mono text-sm break-all">
                <span className="text-primary">{webhookUrl}</span>
                <Button 
                  size="icon" 
                  variant="secondary" 
                  className="absolute top-1.5 right-1.5 h-7 w-7 opacity-0 group-hover:opacity-100 transition-opacity"
                  onClick={handleCopyWebhook}
                >
                  <Copy className="h-3 w-3" />
                </Button>
              </div>
              <div className="mt-4 text-xs text-muted-foreground space-y-3">
                <div className="space-y-1">
                  <p className="text-[10px] uppercase tracking-wider font-mono text-muted-foreground/70">Basic signal</p>
                  <pre className="p-2 bg-background border border-border rounded-md font-mono text-[10px] overflow-x-auto text-primary/80">
{`{
  "contract": "NAS100",
  "side": "{{strategy.order.action}}",
  "size": 1,
  "order_type": "market"
}`}
                  </pre>
                </div>
                <div className="space-y-1">
                  <p className="text-[10px] uppercase tracking-wider font-mono text-muted-foreground/70">With TP / SL — Pine Script alert()</p>
                  <pre className="p-2 bg-background border border-border rounded-md font-mono text-[10px] overflow-x-auto text-primary/80">
{`tp = close + ta.atr(14) * 2.0
sl = close - ta.atr(14) * 1.0
alert(
  '{"contract":"NAS100","side":"buy","size":1,' +
  '"tp_price":' + str.tostring(tp, "#.##") + ',' +
  '"sl_price":' + str.tostring(sl, "#.##") + '}',
  alert.freq_once_per_bar_close
)`}
                  </pre>
                </div>
              </div>
            </CardContent>
          </Card>
          
          <Card className="bg-card">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground uppercase tracking-wider">Top Contract</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {stats?.topContract || "N/A"}
              </div>
              <p className="text-xs text-muted-foreground mt-1">Most traded instrument</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
