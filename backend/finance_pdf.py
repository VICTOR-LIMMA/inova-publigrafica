"""PDF financeiro somente de leitura, a partir dos lançamentos oficiais existentes."""
from collections import defaultdict
from datetime import date, datetime
from io import BytesIO
from xml.sax.saxutils import escape
from zoneinfo import ZoneInfo

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak
from reportlab.graphics.shapes import Drawing, Rect, String

from .database import database_connection
from .errors import ValidationError
from .payment_dates import in_period


def money(value):
    return 'R$ ' + f'{float(value or 0):,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')


def date_br(value):
    return '/'.join(str(value or '').split('-')[::-1]) or 'Não informada'


def period_data(finance, query):
    """Ignora filtros de tipo/busca: o PDF é uma visão completa do período escolhido."""
    start, end = (str(query.get(k, [''])[0] or '').strip() for k in ('inicio', 'fim'))
    for value in (start, end):
        if value:
            try:
                if date.fromisoformat(value).isoformat() != value:
                    raise ValueError()
            except ValueError as error:
                raise ValidationError('Informe um período válido para o relatório.') from error
    if start and end and start > end:
        raise ValidationError('A data inicial não pode ser posterior à final.')
    cutoff = end or datetime.now(ZoneInfo('America/Sao_Paulo')).date().isoformat()
    with database_connection(finance.database_path) as connection:
        # Mesma normalização, cancelamentos e datas usados no Financeiro atual.
        entries = finance._entries(connection, include_items=True)
        expenses = [dict(row) for row in connection.execute(
            'SELECT data_saida,categoria,descricao,valor,usuario_nome FROM saidas_caixa ORDER BY data_saida,criado_em'
        ) if in_period(row['data_saida'], start, end)]
    orders, receipts, pending, quick = [], [], [], defaultdict(lambda: {'quantidade': 0, 'total': 0})
    by_form, by_category = defaultdict(float), defaultdict(float)
    for entry in entries:
        in_sales = in_period(entry['data'], start, end)
        payments = [p for p in entry['pagamentos'] if in_period(p['data'], start, end)]
        if entry['tipo'] == 'pedido' and (in_sales or payments):
            orders.append({**entry, 'pedido_no_periodo': in_sales, 'recebido_periodo': round(sum(p['valor'] for p in payments), 2)})
        if entry['tipo'] == 'venda_rapida' and in_sales:
            quick[entry['data']]['quantidade'] += 1
            quick[entry['data']]['total'] += entry['total']
        for payment in payments:
            by_form[payment['forma']] += payment['valor']
            receipts.append({**payment, 'tipo': entry['tipo'], 'numero': entry['numero'], 'cliente': entry['cliente'], 'atendimento': entry['atendimento'], 'data_pedido': entry['data']})
        if entry['tipo'] == 'pedido' and entry['data'] and entry['data'] <= cutoff:
            paid_at_end = round(sum(p['valor'] for p in entry['pagamentos'] if p['data'] and p['data'] <= cutoff), 2)
            balance = max(0, round(entry['total'] - paid_at_end, 2))
            if balance > 0:
                pending.append({**entry, 'saldo_fim': balance, 'origem': 'Anterior ao período' if start and entry['data'] < start else 'Do período'})
    for expense in expenses:
        by_category[expense['categoria']] += expense['valor']
    received = round(sum(by_form.values()), 2)
    out = round(sum(e['valor'] for e in expenses), 2)
    return {'inicio': start, 'fim': end, 'corte': cutoff, 'pedidos': sorted(orders, key=lambda x: (x['data'], x['numero'])),
            'pagamentos': sorted(receipts, key=lambda x: (x['data'], x['numero'])), 'saidas': expenses,
            'vendas_rapidas': dict(sorted(quick.items())), 'pendencias': sorted(pending, key=lambda x: (x['data'], x['numero'])),
            'por_forma': dict(sorted(by_form.items(), key=lambda x: -x[1])), 'por_categoria': dict(by_category),
            'resumo': {'pedidos': round(sum(e['total'] for e in orders if e['pedido_no_periodo']), 2),
                       'vendas_rapidas': round(sum(v['total'] for v in quick.values()), 2),
                       'recebido': received, 'saidas': out, 'saldo': round(received - out, 2),
                       'pendente_periodo': round(sum(p['saldo_fim'] for p in pending if p['origem'] == 'Do período'), 2),
                       'pendente_anterior': round(sum(p['saldo_fim'] for p in pending if p['origem'] == 'Anterior ao período'), 2)}}


def item_row(item):
    quantity = item.get('quantidade', item.get('qtd', 1))
    unit = item.get('valor_unitario', item.get('valor', 0))
    total = item.get('valor_total', item.get('valorTotal'))
    if total is None:
        total = float(quantity or 0) * float(unit or 0)
    description = str(item.get('descricao') or item.get('desc') or 'Item')
    width, height = item.get('largura_cm', item.get('largura')), item.get('altura_cm', item.get('altura'))
    if width and height:
        description += f'\nMedidas: {width} x {height} cm'
    if item.get('unidade') == 'metro_quadrado':
        rate = item.get('preco_m2', unit)
        unit_label = money(rate) + ' /m²'
    else:
        unit_label = money(unit)
    return (description, str(quantity).replace('.', ','), unit_label, money(total))


def build_pdf(data, user):
    buffer = BytesIO()
    document = SimpleDocTemplate(buffer, pagesize=A4, rightMargin=36, leftMargin=36, topMargin=58, bottomMargin=44,
                                 title='Relatório financeiro - Inova', author='Inova Publigráfica')
    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle(name='ReportTitle', fontName='Helvetica-Bold', fontSize=24, leading=28, textColor=colors.HexColor('#34205a'), spaceAfter=12))
    styles.add(ParagraphStyle(name='Section', fontName='Helvetica-Bold', fontSize=15, leading=19, textColor=colors.HexColor('#6536c7'), spaceBefore=14, spaceAfter=9, keepWithNext=True))
    styles.add(ParagraphStyle(name='Cell', fontName='Helvetica', fontSize=8, leading=11, textColor=colors.HexColor('#222b3b'), splitLongWords=True))
    styles.add(ParagraphStyle(name='Note', fontName='Helvetica', fontSize=9, leading=13, textColor=colors.HexColor('#596174'), spaceAfter=8))
    story = []
    def p(value, style='Cell'):
        # Toda informação comercial é texto, nunca markup fornecido por usuário.
        return Paragraph(escape(str(value or '')).replace('\n', '<br/>'), styles[style])
    def section(title):
        story.append(p(title, 'Section'))
    def table(headers, rows, widths):
        if not rows:
            story.append(p('Nenhum lançamento encontrado.', 'Note'))
            return
        content = [[p(h) for h in headers]] + [[p(v) for v in row] for row in rows]
        t = Table(content, colWidths=widths, repeatRows=1, hAlign='LEFT', splitInRow=1)
        t.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),colors.HexColor('#eee7fa')),
                              ('ROWBACKGROUNDS',(0,1),(-1,-1),[colors.white,colors.HexColor('#f8f9fc')]),
                              ('VALIGN',(0,0),(-1,-1),'TOP'), ('LEFTPADDING',(0,0),(-1,-1),7),
                              ('RIGHTPADDING',(0,0),(-1,-1),7), ('TOPPADDING',(0,0),(-1,-1),8),
                              ('BOTTOMPADDING',(0,0),(-1,-1),8), ('LINEBELOW',(0,0),(-1,0),.7,colors.HexColor('#cdbde9'))]))
        story.append(t)
    now = datetime.now(ZoneInfo('America/Sao_Paulo'))
    period = f"{date_br(data['inicio']) if data['inicio'] else 'Desde o início'} até {date_br(data['fim']) if data['fim'] else 'a data de emissão'}"
    story.extend([p('Relatório financeiro', 'ReportTitle'), p('INOVA PUBLIGRÁFICA', 'Note'), p(period, 'Note'),
                  p(f"Emitido em {now.strftime('%d/%m/%Y às %H:%M')} por {user['nome']}", 'Note')])
    section('1. Resumo do período')
    s = data['resumo']
    table(['Indicador', 'Valor'], [('Pedidos lançados no período',money(s['pedidos'])),
           ('Vendas rápidas realizadas no período',money(s['vendas_rapidas'])), ('Recebimentos no período',money(s['recebido'])),
           ('Saídas no período',money(s['saidas'])), ('Saldo de movimentação (recebido - saídas)',money(s['saldo'])),
           ('Em aberto no fim: pedidos do período',money(s['pendente_periodo'])),
           ('Em aberto no fim: pedidos anteriores',money(s['pendente_anterior']))], [365,158])
    story.append(Spacer(1,12))
    story.append(p('Pedidos lançados não significam dinheiro recebido. Recebimentos usam a data de cada pagamento, inclusive de pedidos antigos. Valores brutos, antes de taxas da maquininha. O saldo de movimentação não representa lucro nem saldo bancário.', 'Note'))
    section('2. Recebimentos por forma de pagamento')
    table(['Forma', 'Recebido', 'Participação'], [(k,money(v),f'{v/s["recebido"]*100:.1f}%'.replace('.',',')) for k,v in data['por_forma'].items()] + ([('TOTAL',money(s['recebido']),'100%')] if s['recebido'] else []), [265,148,110])
    if data['por_forma']:
        chart = Drawing(523, len(data['por_forma'])*28+10)
        maximum = max(data['por_forma'].values())
        for i,(label,value) in enumerate(data['por_forma'].items()):
            y = (len(data['por_forma'])-i-1)*28+8
            chart.add(String(0,y+5,label,fontName='Helvetica',fontSize=9,fillColor=colors.HexColor('#34205a')))
            chart.add(Rect(140,y,230,15,fillColor=colors.HexColor('#f0ebf8'),strokeColor=None))
            chart.add(Rect(140,y,230*value/maximum,15,fillColor=colors.HexColor('#7746dc'),strokeColor=None))
            chart.add(String(385,y+4,money(value),fontName='Helvetica-Bold',fontSize=9))
        story.extend([Spacer(1,12),chart])
    story.append(PageBreak())
    section('3. Pedidos e itens vendidos')
    story.append(p('Inclui pedidos criados no período e pedidos anteriores que receberam pagamento no período. O total lançado considera somente os criados no período. Status e saldo atual refletem a situação na emissão.', 'Note'))
    for e in data['pedidos']:
        section(f"Pedido Nº {e['numero']} - {e['cliente']}")
        story.append(p(f"Data: {date_br(e['data'])} | Atendimento: {e['atendimento']} | Status atual: {e['status']}" + (' | Pedido anterior ao período' if not e['pedido_no_periodo'] else ''), 'Note'))
        table(['Descrição / medidas', 'Quantidade', 'Unitário', 'Total do item'],
              [item_row(i) for i in e.get('itens',[]) if isinstance(i,dict)], [280,58,90,95])
        if not e.get('itens'):
            story.append(p(e['descricao'], 'Note'))
        story.append(Spacer(1,7))
        story.append(p(f"Total do pedido: {money(e['total'])} | Pago no período: {money(e['recebido_periodo'])}\nPago acumulado atual: {money(e['valor_pago'])} | Pendente atual: {money(e['saldo'])}", 'Note'))
        table(['Data do pagamento', 'Forma', 'Valor', 'Referência'],
              [(date_br(x['data']),x['forma'],money(x['valor']),'No período' if in_period(x['data'],data['inicio'],data['fim']) else 'Fora do período') for x in sorted(e['pagamentos'],key=lambda x:x['data'])], [125,160,100,138])
    if not data['pedidos']: story.append(p('Nenhum pedido encontrado.', 'Note'))
    story.append(Spacer(1,16))
    section('4. Vendas rápidas - resumo diário')
    table(['Data da venda', 'Quantidade', 'Total vendido'],[(date_br(k),v['quantidade'],money(v['total'])) for k,v in data['vendas_rapidas'].items()], [200,130,193])
    quick_receipts = defaultdict(float)
    for x in data['pagamentos']:
        if x['tipo']=='venda_rapida': quick_receipts[(x['data'],x['forma'])]+=x['valor']
    section('Recebimentos das vendas rápidas por dia e forma')
    table(['Data do pagamento', 'Forma', 'Recebido'],[(date_br(k[0]),k[1],money(v)) for k,v in sorted(quick_receipts.items())], [180,180,163])
    section('5. Conferência dos recebimentos de pedidos')
    table(['Data / pedido', 'Cliente / atendimento', 'Forma', 'Recebido'],
          [(f"{date_br(x['data'])}\nNº {x['numero']}",f"{x['cliente']}\n{x['atendimento']}",x['forma'],money(x['valor'])) for x in data['pagamentos'] if x['tipo']=='pedido'], [105,218,100,100])
    story.append(Spacer(1,16))
    section('6. Saídas do período')
    table(['Tópico', 'Total'],[(k,money(v)) for k,v in data['por_categoria'].items()]+[('TOTAL',money(s['saidas']))], [365,158])
    story.append(Spacer(1,12))
    table(['Data', 'Tópico', 'Descrição', 'Quem lançou', 'Valor'],[(date_br(e['data_saida']),e['categoria'],e['descricao'],e['usuario_nome'],money(e['valor'])) for e in data['saidas']], [65,85,180,95,98])
    section('7. Pendências no fim do período')
    story.append(p(f"Posição até {date_br(data['corte'])}, calculada pelos pagamentos registrados até essa data. A coluna atual desconta também pagamentos posteriores. Pedidos anteriores aparecem mesmo sem movimentação no período. Sem vencimento registrado, estes valores são em aberto, não necessariamente atrasados.", 'Note'))
    table(['Pedido / data', 'Cliente / origem', 'Em aberto no fim', 'Em aberto atual'],
          [(f"Nº {x['numero']}\n{date_br(x['data'])}",f"{x['cliente']}\n{x['origem']}",money(x['saldo_fim']),money(x['saldo'])) for x in data['pendencias']], [105,208,105,105])
    story.append(Spacer(1,12))
    story.append(p('Relatório gerado a partir dos registros ativos na emissão. Cancelamentos e edições posteriores podem alterar um relatório reemitido. Pagamentos antigos sem data individual usam a data original do pedido, conforme o Financeiro. Este documento não fecha nem bloqueia o caixa.', 'Note'))
    def footer(canvas, doc):
        canvas.saveState()
        canvas.setStrokeColor(colors.HexColor('#ddd5ed'))
        canvas.line(36, A4[1]-35,A4[0]-36,A4[1]-35)
        canvas.setFont('Helvetica-Bold',9)
        canvas.setFillColor(colors.HexColor('#6536c7'))
        canvas.drawString(36,A4[1]-28,'INOVA | FINANCEIRO')
        canvas.setFont('Helvetica',8)
        canvas.setFillColor(colors.HexColor('#596174'))
        canvas.drawString(36,25,'Relatório administrativo - '+now.strftime('%d/%m/%Y %H:%M'))
        canvas.drawRightString(A4[0]-36,25,f'Página {doc.page}')
        canvas.restoreState()
    document.build(story,onFirstPage=footer,onLaterPages=footer)
    return buffer.getvalue()
