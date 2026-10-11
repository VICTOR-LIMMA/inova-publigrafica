"""Status-only writes against an isolated database; no production fixtures."""
import json
import tempfile
import unittest
from pathlib import Path
from backend.database import initialize, database_connection
from backend.services import RecordService, ValidationError
from backend.routes import ApiRoutes, ApiError
from backend.frontend_routes import is_frontend_path

class BudgetKanbanTest(unittest.TestCase):
    def test_status_persistence_permissions_and_order_regression(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'test.db'
            initialize(path)
            records = RecordService(path)
            routes = ApiRoutes(records)
            tokens = []
            for name, profile in [('a', 'administrador'), ('b', 'vendedor'), ('c', 'producao')]:
                routes.auth.create_user(name, name, 'local-test-secret', profile)
                tokens.append(routes.auth.login(name, 'local-test-secret')[0])
            original = {'id':'budget', 'number':'000001', 'tipo':'Orçamento', 'status':'Enviado',
                        'cliente':{'nome':'Cliente', 'vendedor':'Original'}, 'total':100, 'items':[],
                        'pagamentos':[], 'criadoPor':{'id':'someone-else'}}
            order = {**original, 'id':'order', 'tipo':'Pedido', 'status':'Arte-Final', 'valorPago':0}
            with database_connection(path) as c:
                for doc in [original, order]:
                    c.execute('INSERT INTO registros VALUES (?,?,?,?,?,?,?)',
                              (doc['id'],'documento','1','Cliente',doc['status'],'2026-10-11',json.dumps(doc)))
            def move(token, **payload):
                return routes.dispatch('POST',['api','documentos','budget','status'],payload=payload,token=token)[1]
            with self.assertRaises(ApiError) as error: move(None,status='Aprovado')
            self.assertEqual(error.exception.status,401)
            for payload in [{'status':'Recusado'}, {'status':'Recusado','motivoRecusa':'Inventado'}, {'status':'Produção'}]:
                with self.assertRaises(ValidationError): move(tokens[1],**payload)
                self.assertEqual(records.list('documento')[0]['status'],'Enviado')
            result = move(tokens[1],status='Recusado',motivoRecusa='Prazo')
            self.assertEqual(result['motivoRecusa'],'Prazo')
            result = move(tokens[0],status='Aprovado')
            self.assertNotIn('motivoRecusa',result)
            for k,v in original.items():
                if k != 'status': self.assertEqual(result[k],v)
            for token in tokens:
                data = routes.dispatch('GET',['api','documentos'],token=token)[1]
                self.assertEqual(next(d for d in data if d['id']=='budget')['status'],'Aprovado')
            with database_connection(path) as c:
                row=c.execute("SELECT status,dados_json FROM registros WHERE id='budget'").fetchone()
                self.assertEqual(row['status'],json.loads(row['dados_json'])['status'])
                self.assertEqual(c.execute('SELECT COUNT(*) FROM registros').fetchone()[0],2)
            with self.assertRaises(ValidationError): records.update_document_status('order',{'status':'Entregue'})
            self.assertEqual(records.update_document_status('order',{'status':'Produção'})['status'],'Produção')
            self.assertTrue(is_frontend_path('/kanban-orcamentos'))
            self.assertFalse(is_frontend_path('/api/kanban-orcamentos'))

if __name__ == '__main__': unittest.main()
