"""A curva semanal acompanha pagamentos reais, mesmo com outro filtro aberto."""

import json
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

from backend.dashboard import DashboardService
from backend.dashboard_details import DashboardDetailsService
from backend.database import database_connection, initialize
from backend.payment_dates import local_today


class DashboardTrendTestCase(unittest.TestCase):
    def test_recebimentos_semanais_independem_do_periodo_e_status(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "dashboard.db"
            initialize(path)
            today = date.fromisoformat(local_today())
            day = lambda offset: (today + timedelta(days=offset)).isoformat()
            with database_connection(path) as connection:
                connection.execute(
                    "INSERT INTO usuarios(id,nome,login,senha_hash,perfil,criado_em,atualizado_em) "
                    "VALUES(?,?,?,?,?,?,?)",
                    ("user", "Teste", "teste", "hash", "administrador", day(0), day(0)),
                )
                for number, status in (("001", "Produção"), ("002", "Cancelado")):
                    connection.execute(
                        "INSERT INTO pedidos(id,numero,data_pedido,status,subtotal,total,valor_pago,saldo,criado_em,atualizado_em) "
                        "VALUES(?,?,?,?,?,?,?,?,?,?)",
                        (number, number, day(-30), status, 100, 100, 50, 50, day(-30), day(-30)),
                    )
                for identifier, order, when, value in (
                    ("p1", "001", day(-1), 20), ("p2", "001", day(0), 30),
                    ("p3", "002", day(0), 50), ("p4", "001", day(-8), 5),
                ):
                    connection.execute(
                        "INSERT INTO pagamentos(id,pedido_id,data_pagamento,valor,forma_pagamento,criado_em) "
                        "VALUES(?,?,?,?,?,?)", (identifier, order, when, value,
                                                  "Dinheiro" if identifier == "p1" else "PIX", when),
                    )
                connection.execute(
                    "INSERT INTO vendas_rapidas(id,descricao,valor_vendido,valor_pago,vendedor,usuario_id,data_venda,criado_em,loja) "
                    "VALUES(?,?,?,?,?,?,?,?,?)",
                    ("sale", "Cópias", 25, 25, "Teste", "user", day(-1), day(-1), "Loja"),
                )
                connection.execute(
                    "INSERT INTO vendas_rapidas_pagamentos(id,venda_rapida_id,valor,forma_pagamento,recebido_por,criado_em) "
                    "VALUES(?,?,?,?,?,?)", ("q1", "sale", 25, "PIX", "user", day(-1)),
                )
                document = {
                    "tipo": "Pedido", "data": day(-20), "status": "Arte-Final", "total": 15,
                    "valorPago": 15, "pagamentos": [{"valor": 15, "forma": "PIX", "registradoEm": day(-3)}],
                }
                connection.execute(
                    "INSERT INTO registros(id,categoria,numero,cliente,status,atualizado_em,dados_json) "
                    "VALUES(?,?,?,?,?,?,?)",
                    ("legacy", "documento", "003", "Cliente", "Arte-Final", day(-3), json.dumps(document)),
                )

            service = DashboardService(path)
            user = {"perfil": "administrador"}
            expected = [0, 0, 0, 15, 0, 45, 30]
            for query in (
                {"inicio": [day(0)], "fim": [day(0)]},
                {"inicio": [day(-40)], "fim": [day(-30)], "status": ["Enviar para produção"]},
            ):
                result = service.data(query, user)
                self.assertEqual([item["data"] for item in result["recebimentos_ultimos_7_dias"]],
                                 [day(-offset) for offset in range(6, -1, -1)])
                self.assertEqual([item["total"] for item in result["recebimentos_ultimos_7_dias"]], expected)
            self.assertEqual(service.data({"inicio": [day(0)], "fim": [day(0)]}, user)["vendas_por_dia"],
                             [{"data": day(0), "total": 30}])
            quick_result = service.data({"inicio": [day(-1)], "fim": [day(-1)]}, user)
            self.assertEqual([{k: p[k] for k in ("valor", "forma", "data")} for p in quick_result["vendas_rapidas"][0]["pagamentos"]],
                             [{"valor": 25.0, "forma": "PIX", "data": day(-1)}])

            details = DashboardDetailsService(path)
            for when, method, value in ((day(-1), "Dinheiro", 20), (day(0), "PIX", 30)):
                result = details.list({"tipo": ["pedidos_recebidos"], "inicio": [when], "fim": [when]}, user)
                order = next(item for item in result["itens"] if item["id"] == "001")
                self.assertEqual(order["valor_pago"], value)
                self.assertEqual([{k: p[k] for k in ("valor", "forma", "data")} for p in order["pagamentos"]], [{"valor": value, "forma": method, "data": when}])


if __name__ == "__main__":
    unittest.main()

