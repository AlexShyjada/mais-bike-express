import { EmptyState } from "../../ui/Feedback";

/**
 * Provisório: o quadro de pedidos volta no próximo PR, já sobre o modelo novo
 * (orders, order_items, service_versions e appointments — ver migrations/0001_init.sql).
 */
export function OrdersPage() {
  return (
    <EmptyState
      icon="board"
      title="Quadro de pedidos em construção"
      text="Os pedidos feitos pelo site vão aparecer aqui, organizados por etapa."
    />
  );
}
