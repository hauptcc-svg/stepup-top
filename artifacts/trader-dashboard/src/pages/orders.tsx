import { useState } from "react";
import { useListOrders, getListOrdersQueryKey } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { format } from "date-fns";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Search, ArrowUpRight, ArrowDownRight } from "lucide-react";

const OrderSide = { buy: "buy", sell: "sell" } as const;
const OrderStatus = { filled: "filled", rejected: "rejected", pending: "pending", cancelled: "cancelled" } as const;

export default function Orders() {
  const [filterSide, setFilterSide] = useState<string>("all");
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [searchContract, setSearchContract] = useState("");

  const { data: orders, isLoading } = useListOrders({
    query: {
      queryKey: getListOrdersQueryKey(),
      refetchInterval: 10000,
    }
  });

  const filteredOrders = orders?.filter(order => {
    if (filterSide !== "all" && order.side !== filterSide) return false;
    if (filterStatus !== "all" && order.status !== filterStatus) return false;
    if (searchContract && !order.contract.toLowerCase().includes(searchContract.toLowerCase())) return false;
    return true;
  }) || [];

  const statusClass = (status: string) =>
    status === OrderStatus.filled ? "bg-success/10 text-success border-success/30" :
    status === OrderStatus.rejected ? "bg-destructive/10 text-destructive border-destructive/30" :
    "bg-warning/10 text-warning border-warning/30";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight mb-1">Order History</h1>
        <p className="text-muted-foreground font-mono text-sm">All automated and manual executions.</p>
      </div>

      <Card className="bg-card">
        <CardHeader>
          <div className="flex flex-col gap-3">
            <div>
              <CardTitle>Execution Log</CardTitle>
              <CardDescription>Viewing {filteredOrders.length} records</CardDescription>
            </div>
            
            {/* Filters */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[120px]">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input 
                  placeholder="Contract..." 
                  className="pl-9 h-9 font-mono text-sm"
                  value={searchContract}
                  onChange={(e) => setSearchContract(e.target.value)}
                />
              </div>
              <Select value={filterSide} onValueChange={setFilterSide}>
                <SelectTrigger className="w-28 h-9 shrink-0">
                  <SelectValue placeholder="Side" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Sides</SelectItem>
                  <SelectItem value={OrderSide.buy}>Buy</SelectItem>
                  <SelectItem value={OrderSide.sell}>Sell</SelectItem>
                </SelectContent>
              </Select>
              <Select value={filterStatus} onValueChange={setFilterStatus}>
                <SelectTrigger className="w-32 h-9 shrink-0">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value={OrderStatus.filled}>Filled</SelectItem>
                  <SelectItem value={OrderStatus.rejected}>Rejected</SelectItem>
                  <SelectItem value={OrderStatus.pending}>Pending</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {/* Mobile card view */}
          <div className="md:hidden space-y-2">
            {isLoading ? (
              <div className="text-center py-8 text-muted-foreground font-mono text-sm">LOADING_DATA...</div>
            ) : filteredOrders.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground font-mono text-sm border border-dashed border-border rounded-md">NO_RECORDS_FOUND</div>
            ) : filteredOrders.map((order) => (
              <div key={order.id} className="border border-border rounded-lg p-3 bg-background/50 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className={`p-1.5 rounded ${order.side === OrderSide.buy ? 'bg-success/10 text-success' : 'bg-destructive/10 text-destructive'}`}>
                      {order.side === OrderSide.buy ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownRight className="h-4 w-4" />}
                    </div>
                    <span className="font-bold text-foreground">{order.contract}</span>
                    <span className="text-xs font-mono text-muted-foreground">{order.size}x</span>
                  </div>
                  <Badge variant="secondary" className={`font-mono text-[10px] uppercase border ${statusClass(order.status)}`}>
                    {order.status}
                  </Badge>
                </div>
                <div className="flex items-center justify-between text-xs text-muted-foreground font-mono">
                  <span>{format(new Date(order.createdAt), "MMM d HH:mm:ss")}</span>
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline" className="font-mono text-[10px] uppercase">{order.source}</Badge>
                    <span className="uppercase">{order.orderType}</span>
                  </div>
                </div>
                {order.errorMessage && (
                  <div className="text-[10px] font-mono text-destructive/80 truncate">{order.errorMessage}</div>
                )}
                {order.orderId && !order.errorMessage && (
                  <div className="text-[10px] font-mono text-muted-foreground truncate">ID: {order.orderId}</div>
                )}
              </div>
            ))}
          </div>

          {/* Desktop table view */}
          <div className="hidden md:block border border-border rounded-md">
            <Table>
              <TableHeader className="bg-secondary/50">
                <TableRow>
                  <TableHead className="font-mono text-xs text-muted-foreground">TIMESTAMP</TableHead>
                  <TableHead className="font-mono text-xs text-muted-foreground">CONTRACT</TableHead>
                  <TableHead className="font-mono text-xs text-muted-foreground">SIDE</TableHead>
                  <TableHead className="font-mono text-xs text-muted-foreground text-right">SIZE</TableHead>
                  <TableHead className="font-mono text-xs text-muted-foreground">TYPE</TableHead>
                  <TableHead className="font-mono text-xs text-muted-foreground">SOURCE</TableHead>
                  <TableHead className="font-mono text-xs text-muted-foreground">STATUS</TableHead>
                  <TableHead className="font-mono text-xs text-muted-foreground">MSG/ID</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-8 text-muted-foreground font-mono text-sm">
                      LOADING_DATA...
                    </TableCell>
                  </TableRow>
                ) : filteredOrders.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-8 text-muted-foreground font-mono text-sm">
                      NO_RECORDS_FOUND
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredOrders.map((order) => (
                    <TableRow key={order.id} className="hover:bg-secondary/30 transition-colors">
                      <TableCell className="font-mono text-xs whitespace-nowrap">
                        {format(new Date(order.createdAt), "yyyy-MM-dd HH:mm:ss")}
                      </TableCell>
                      <TableCell className="font-bold">{order.contract}</TableCell>
                      <TableCell>
                        <Badge 
                          variant="outline" 
                          className={`font-mono text-[10px] uppercase border-transparent ${
                            order.side === OrderSide.buy 
                              ? "bg-success/20 text-success" 
                              : "bg-destructive/20 text-destructive"
                          }`}
                        >
                          {order.side}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono">{order.size}</TableCell>
                      <TableCell className="font-mono text-xs uppercase text-muted-foreground">{order.orderType}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono text-[10px] uppercase text-muted-foreground">
                          {order.source}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge 
                          variant="secondary" 
                          className={`font-mono text-[10px] uppercase border ${statusClass(order.status)}`}
                        >
                          {order.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-[10px] text-muted-foreground max-w-[200px] truncate">
                        {order.errorMessage || order.orderId || "-"}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
