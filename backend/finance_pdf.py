"""PDF financeiro somente de leitura, a partir dos lançamentos oficiais existentes."""
from collections import defaultdict
from datetime import date, datetime, timedelta
from io import BytesIO
from zoneinfo import ZoneInfo

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from pathlib import Path
import math
import reportlab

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
        entries = finance._entries(connection)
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
            'vendas': [e for e in entries if in_period(e['data'], start, end)],
            'pagamentos': sorted(receipts, key=lambda x: (x['data'], x['numero'])), 'saidas': expenses,
            'vendas_rapidas': dict(sorted(quick.items())), 'pendencias': sorted(pending, key=lambda x: (x['data'], x['numero'])),
            'por_forma': dict(sorted(by_form.items(), key=lambda x: -x[1])), 'por_categoria': dict(by_category),
            'resumo': {'pedidos': round(sum(e['total'] for e in orders if e['pedido_no_periodo']), 2),
                       'vendas_rapidas': round(sum(v['total'] for v in quick.values()), 2),
                       'recebido': received, 'saidas': out, 'saldo': round(received - out, 2),
                       'pendente_periodo': round(sum(p['saldo_fim'] for p in pending if p['origem'] == 'Do período'), 2),
                       'pendente_anterior': round(sum(p['saldo_fim'] for p in pending if p['origem'] == 'Anterior ao período'), 2)}}



def consolidated(data):
    """Agrupa a apresentação; nenhuma venda, parcela ou saída é descartada dos totais."""
    sales = data['vendas']
    sellers = defaultdict(lambda: {'quantidade': 0, 'total': 0.0})
    for entry in sales:
        seller = entry['atendimento'].strip()
        label = seller if seller and seller != 'Não informado' else 'Sem vínculo informado'
        sellers[label]['quantidade'] += 1
        sellers[label]['total'] += entry['total']
    unknown = sellers.pop('Sem vínculo informado', None)
    ranked = sorted(sellers.items(), key=lambda x: (-x[1]['total'], x[0]))
    top_sellers = ranked[:5]
    if ranked[5:]:
        top_sellers.append(('Demais atendimentos', {
            'quantidade': sum(x['quantidade'] for _, x in ranked[5:]),
            'total': sum(x['total'] for _, x in ranked[5:])}))
    if unknown:
        top_sellers.append(('Sem vínculo informado', unknown))
    categories = sorted(data['por_categoria'].items(), key=lambda x: (-x[1], x[0]))
    top_categories = categories[:5]
    if categories[5:]:
        top_categories.append(('Outras categorias', sum(v for _, v in categories[5:])))
    pending = sorted(data['pendencias'], key=lambda x: (-x['saldo_fim'], x['numero']))
    total_sold = round(data['resumo']['pedidos'] + data['resumo']['vendas_rapidas'], 2)
    return {'vendido': total_sold, 'quantidade': len(sales),
            'ticket': round(total_sold / len(sales), 2) if sales else 0,
            'atendimentos': top_sellers, 'categorias': top_categories,
            'maiores_saidas': sorted(data['saidas'], key=lambda x: (-x['valor'], x['data_saida']))[:5],
            'maiores_pendencias': pending[:5], 'demais_pendencias_quantidade': len(pending[5:]),
            'demais_pendencias_total': round(sum(x['saldo_fim'] for x in pending[5:]), 2)}


def evolution(data):
    """Intervalos inclusivos, com no máximo 31 pontos e agregação temporal explícita."""
    dated = [x['data'] for x in data['pagamentos']] + [x['data_saida'] for x in data['saidas']]
    first = data['inicio'] or (min(dated) if dated else data['fim'] or data['corte'])
    last = data['fim'] or max([data['corte']]+dated)
    start, end = date.fromisoformat(first), date.fromisoformat(last)
    if end < start: end = start
    days = (end - start).days + 1
    monthly = days > 180
    if monthly:
        months = (end.year - start.year) * 12 + end.month - start.month + 1
        stride = max(1, math.ceil(months / 12))
        count = math.ceil(months / stride)
        dates = []
        for i in range(count):
            index = start.year * 12 + start.month - 1 + i * stride
            dates.append(start if i == 0 else date(index // 12, index % 12 + 1, 1))
        def bucket(raw):
            day = date.fromisoformat(raw)
            return ((day.year-start.year)*12+day.month-start.month)//stride
        grouping = 'Por mês' if stride == 1 else f'Blocos de {stride} meses'
    else:
        stride = 1 if days <= 31 else 7
        count = math.ceil(days / stride)
        dates = [start + timedelta(days=i*stride) for i in range(count)]
        def bucket(raw): return (date.fromisoformat(raw)-start).days//stride
        grouping = 'Por dia' if stride == 1 else 'Por semana (blocos de 7 dias)'
    values = [{'data': d.isoformat(), 'recebido': 0.0, 'saidas': 0.0} for d in dates]
    for items, field, date_key in [(data['pagamentos'], 'recebido', 'data'), (data['saidas'], 'saidas', 'data_saida')]:
        for item in items:
            index = bucket(item[date_key])
            if 0 <= index < len(values): values[index][field] += item['valor']
    for row in values:
        row['recebido'], row['saidas'] = round(row['recebido'], 2), round(row['saidas'], 2)
    return grouping, values


def build_pdf(data, user):
    """Três páginas A4 fixas. Rankings e agregações limitam o volume visual, nunca os cálculos."""
    # Fontes incorporadas evitam substituições e mantêm espaçamento normal entre letras.
    font_dir = Path(reportlab.__file__).parent / 'fonts'
    for name, filename in [('InovaSans','Vera.ttf'),('InovaSansBold','VeraBd.ttf')]:
        if name not in pdfmetrics.getRegisteredFontNames():
            pdfmetrics.registerFont(TTFont(name, str(font_dir / filename)))
    stream = BytesIO()
    pdf = canvas.Canvas(stream, pagesize=A4)
    pdf.setTitle('Relatório financeiro consolidado - Inova')
    pdf.setAuthor('Inova Publigráfica')
    width, height = A4
    left, right = 36, width - 36
    available = right - left
    ink, muted = colors.HexColor('#222c3d'), colors.HexColor('#606b7c')
    purple, green, orange = colors.HexColor('#7043cc'), colors.HexColor('#00855c'), colors.HexColor('#c76319')
    border, pale = colors.HexColor('#dfe3ec'), colors.HexColor('#f4f5f9')
    s, grouped = data['resumo'], consolidated(data)
    now = datetime.now(ZoneInfo('America/Sao_Paulo'))
    period = f"{date_br(data['inicio']) if data['inicio'] else 'Desde o início'} até {date_br(data['fim'])}" if data['fim'] else f"{date_br(data['inicio']) if data['inicio'] else 'Todas as datas'} • Sem limite final"

    def text(value, x, y, size=10, bold=False, color=ink, align='left', max_width=None):
        value = ' '.join(str(value).split())
        font = 'InovaSansBold' if bold else 'InovaSans'
        if max_width:
            original = value
            while value and pdfmetrics.stringWidth(value, font, size) > max_width:
                value = value[:-1]
            if value != original:
                while value and pdfmetrics.stringWidth(value+'…',font,size)>max_width:value=value[:-1]
                value = value.rstrip()+'…'
        pdf.setFont(font,size);pdf.setFillColor(color)
        if align == 'right':pdf.drawRightString(x,y,value)
        elif align == 'center':pdf.drawCentredString(x,y,value)
        else:pdf.drawString(x,y,value)

    def wrapped(value, x, y, max_width, size=10, max_lines=2, color=muted):
        # Somente textos descritivos são resumidos. Valores nunca são truncados.
        words = ' '.join(str(value).split()).split(' ')
        lines, line = [], ''
        for word in words:
            candidate = (line+' '+word).strip()
            if line and pdfmetrics.stringWidth(candidate,'InovaSans',size)>max_width:
                lines.append(line);line=word
            else:line=candidate
        if line:lines.append(line)
        for i, line in enumerate(lines[:max_lines]):
            if i==max_lines-1 and len(lines)>max_lines:line+='…'
            text(line,x,y-i*(size+3),size,color=color,max_width=max_width)

    def heading(title, y):text(title,left,y,14,True,purple)

    def frame(number, title):
        pdf.setFillColor(colors.white);pdf.rect(0,0,width,height,fill=1,stroke=0)
        text('INOVA PUBLIGRÁFICA',left,height-38,10,True,purple)
        text(f'{number:02d} / {title}',right,height-38,9,True,muted,'right')
        text(period,left,height-57,10)
        text('Relatório financeiro consolidado',left,height-79,19,True)
        wrapped(f"Emitido em {now.strftime('%d/%m/%Y às %H:%M')} • Responsável: {user['nome']}",left,height-98,available,9,1)
        pdf.setStrokeColor(border);pdf.line(left,height-113,right,height-113)
        pdf.line(left,34,right,34)
        text('Administrativo • Valores em reais (R$)',left,21,9,color=muted)
        text(f'Página {number} de 3',right,21,9,color=muted,align='right')

    def table(top, headers, rows, fractions, numeric=(), row_height=24):
        widths = [available*f for f in fractions]
        xs=[left]
        for w in widths:xs.append(xs[-1]+w)
        pdf.setFillColor(colors.HexColor('#eee8f8'));pdf.rect(left,top-25,available,25,fill=1,stroke=0)
        for i,h in enumerate(headers):text(h,xs[i]+7 if i not in numeric else xs[i+1]-7,top-16,9,True,align='left' if i not in numeric else 'right',max_width=widths[i]-14)
        y=top-25
        for index,row in enumerate(rows):
            if index%2==0:
                pdf.setFillColor(pale);pdf.rect(left,y-row_height,available,row_height,fill=1,stroke=0)
            for i,value in enumerate(row):
                if i in numeric:text(value,xs[i+1]-7,y-15,9,align='right')
                elif row_height>=28:wrapped(value,xs[i]+7,y-12,widths[i]-14,9,2,ink)
                else:text(value,xs[i]+7,y-15,9,max_width=widths[i]-14)
            y-=row_height
        return y

    def bars(rows, top, total, color=purple, full_width=True, step=29):
        if not rows:
            text('Nenhuma movimentação no período.',left,top-12,10,color=muted)
            return
        maximum=max(v for _,v in rows) or 1
        for i,(label,value) in enumerate(rows):
            y=top-i*step
            if full_width:
                text(label,left,y,10,max_width=157)
                x, bar_width=left+166,174
                text(money(value),right-55,y,10,True,align='right')
                text(f'{100*value/total:.1f}%'.replace('.',',') if total else '0,0%',right,y,9,color=muted,align='right')
            else:
                text(label,left,y,9,max_width=212)
                x,bar_width=left,215
            pdf.setFillColor(pale);pdf.roundRect(x,y-8 if full_width else y-14,bar_width,7,3,fill=1,stroke=0)
            pdf.setFillColor(color);pdf.roundRect(x,y-8 if full_width else y-14,max(0.1,bar_width*value/maximum),7,3,fill=1,stroke=0)

    # PÁGINA 1: indicadores e série temporal.
    frame(1,'Resumo financeiro')
    cards=[('Total vendido no período',money(grouped['vendido']),'Pedidos + vendas rápidas',purple),
           ('Efetivamente recebido',money(s['recebido']),'Pela data de cada pagamento',green),
           ('Saídas do período',money(s['saidas']),'Pela data de lançamento',orange),
           ('Saldo de movimentação',money(s['saldo']),'Recebido menos saídas',green),
           ('Em aberto no encerramento',money(s['pendente_periodo']+s['pendente_anterior']),'Pedidos do período + anteriores',orange),
           ('Vendas e ticket médio',str(grouped['quantidade'])+(' venda' if grouped['quantidade']==1 else ' vendas'),'Ticket médio: '+money(grouped['ticket']),purple)]
    gap=12;card_width=(available-gap)/2
    for i,(label,value,detail,color) in enumerate(cards):
        x=left+(i%2)*(card_width+gap);top=height-137-(i//2)*92
        pdf.setFillColor(pale);pdf.setStrokeColor(border);pdf.roundRect(x,top-80,card_width,80,8,fill=1,stroke=1)
        pdf.setFillColor(color);pdf.roundRect(x+12,top-21,3,10,1,fill=1,stroke=0)
        text(label,x+23,top-20,10,True,max_width=card_width-34)
        value_size=18 if pdfmetrics.stringWidth(value,'InovaSansBold',18)<=card_width-28 else 14
        text(value,x+14,top-47,value_size,True,color)
        text(detail,x+14,top-66,9,color=muted)
    heading('Evolução dos recebimentos e das saídas',height-429)
    grouping, series=evolution(data)
    text(grouping+' • Datas inclusivas • Valores em R$',left,height-446,9,color=muted)
    chart_bottom,chart_top=150,height-482
    chart_left,chart_right=left+99,right-8
    maximum=max([v[k] for v in series for k in ('recebido','saidas')]+[1])
    ceiling=maximum*1.12
    for i in range(5):
        y=chart_bottom+(chart_top-chart_bottom)*i/4
        pdf.setStrokeColor(border);pdf.setLineWidth(.5);pdf.line(chart_left,y,chart_right,y)
        text(money(ceiling*i/4),chart_left-9,y-3,9,color=muted,align='right')
    def point(i,value):return (chart_left+(chart_right-chart_left)*i/max(1,len(series)-1),chart_bottom+(chart_top-chart_bottom)*value/ceiling)
    for key,color in [('recebido',green),('saidas',orange)]:
        pdf.setStrokeColor(color);pdf.setFillColor(color);pdf.setLineWidth(1.8)
        for i,row in enumerate(series):
            x,y=point(i,row[key])
            if i:pdf.line(*point(i-1,series[i-1][key]),x,y)
            pdf.circle(x,y,2.3,fill=1,stroke=0)
    if not data['pagamentos'] and not data['saidas']:
        text('Sem recebimentos ou saídas no período.',(chart_left+chart_right)/2,(chart_top+chart_bottom)/2,10,color=muted,align='center')
    indices=sorted({round(i*(len(series)-1)/min(5,max(1,len(series)-1))) for i in range(min(6,len(series)))})
    for i in indices:
        x,_=point(i,0);raw=series[i]['data'];label=date_br(raw)[:5] if not grouping.startswith(('Por mês','Blocos')) else raw[5:7]+'/'+raw[:4]
        half_label=pdfmetrics.stringWidth(label,'InovaSans',9)/2
        x=max(left+half_label,min(right-half_label,x))
        text(label,x,chart_bottom-17,9,color=muted,align='center')
    for x,label,color in [(left,'Recebimentos',green),(left+150,'Saídas',orange)]:
        pdf.setFillColor(color);pdf.circle(x+4,chart_top+16,3,fill=1,stroke=0);text(label,x+14,chart_top+13,10,color=muted)
    wrapped('Vendido é o valor das vendas realizadas. Recebido é dinheiro registrado no período, inclusive de pedidos antigos. O saldo de movimentação não é lucro nem saldo bancário.',left,104,available,10,3)
    pdf.showPage()

    # PÁGINA 2: formas de pagamento, origem das vendas e atendimentos.
    frame(2,'Vendas e recebimentos')
    heading('Recebimentos por forma de pagamento',height-140)
    text('Pedidos e vendas rápidas • Total recebido: '+money(s['recebido']),left,height-159,10,color=muted)
    forms=sorted(data['por_forma'].items(),key=lambda x: (-x[1],x[0]))
    bars(forms,height-188,s['recebido'],step=24)
    form_bottom=height-188-max(1,len(forms))*24
    compare_top=form_bottom-32
    heading('Vendas realizadas no período',compare_top)
    count_orders=sum(e['tipo']=='pedido' for e in data['vendas'])
    count_quick=len(data['vendas'])-count_orders
    table(compare_top-17,['Origem','Quantidade','Total vendido'],[
        ['Pedidos',str(count_orders),money(s['pedidos'])],['Vendas rápidas',str(count_quick),money(s['vendas_rapidas'])],
        ['TOTAL GERAL',str(grouped['quantidade']),money(grouped['vendido'])]], [.5,.19,.31],numeric=(1,2))
    seller_top=compare_top-144
    heading('Vendas por vendedor / atendimento',seller_top)
    text('Mesma base do total vendido; parcelas não contam como novas vendas.',left,seller_top-19,9,color=muted)
    rows=[[name,str(v['quantidade']),money(v['total'])] for name,v in grouped['atendimentos']]
    if not rows:rows=[['Sem vendas no período','0',money(0)]]
    rows.append(['TOTAL GERAL',str(grouped['quantidade']),money(grouped['vendido'])])
    table(seller_top-33,['Atendimento','Vendas','Total vendido'],rows,[.52,.17,.31],numeric=(1,2),row_height=20)
    pdf.showPage()

    # PÁGINA 3: grupos de despesas e rankings limitados.
    frame(3,'Despesas e valores em aberto')
    heading('Saídas por categoria / tópico',height-140)
    categories=grouped['categorias']
    if categories:
        bars(categories,height-165,s['saidas'],orange,False,20)
        # Tabela ao lado do gráfico, evitando repetir uma listagem extensa.
        text('Valor',right-55,height-155,9,True,align='right');text('%',right,height-155,9,True,align='right')
        for i,(_,value) in enumerate(categories):
            y=height-165-i*20
            text(money(value),right-55,y,9,align='right')
            text(f'{100*value/s["saidas"]:.1f}%'.replace('.',','),right,y,9,color=muted,align='right')
        text('Total das saídas: '+money(s['saidas']),left,height-165-len(categories)*20-18,10,True)
    else:text('Nenhuma saída no período. Total: '+money(0),left,height-173,10,color=muted)
    expense_top=height-165-max(1,len(categories))*20-45
    heading('Cinco maiores saídas do período',expense_top)
    expense_rows=[[date_br(x['data_saida']),x['categoria'],x['descricao'],money(x['valor'])] for x in grouped['maiores_saidas']]
    if not expense_rows:expense_rows=[['—','Sem saídas','',money(0)]]
    expense_bottom=table(expense_top-16,['Data','Categoria','Descrição resumida','Valor'],expense_rows,[.15,.21,.42,.22],numeric=(3,),row_height=28)
    pending_top=expense_bottom-28
    heading('Valores em aberto no encerramento',pending_top)
    text('Até '+date_br(data['corte'])+' • '+str(len(data['pendencias']))+' pedidos em aberto',left,pending_top-19,10,color=muted)
    text('Total: '+money(s['pendente_periodo']+s['pendente_anterior']),right,pending_top-19,11,True,orange,'right')
    text('Do período: '+money(s['pendente_periodo'])+' • Anteriores: '+money(s['pendente_anterior']),left,pending_top-39,10)
    pending_rows=[[x['numero'],x['cliente'],money(x['saldo_fim'])] for x in grouped['maiores_pendencias']]
    pending_rows.append([f"Demais: {grouped['demais_pendencias_quantidade']}",'Demais pendências consolidadas',money(grouped['demais_pendencias_total'])])
    if not data['pendencias']:pending_rows=[['—','Nenhum pedido em aberto',money(0)]]
    pending_bottom=table(pending_top-56,['Até 5 maiores pedidos','Cliente','Em aberto'],pending_rows,[.26,.46,.28],numeric=(2,),row_height=22)
    text('Pendências até a data final; pagamentos posteriores não descontados. Não indica atraso.',left,pending_bottom-19,9,color=muted)
    text('Base: registros ativos; pagamentos sem data individual usam a data do pedido.',left,pending_bottom-33,9,color=muted)
    text('Detalhamento completo disponível na exportação Excel.',left,pending_bottom-47,9,color=muted)
    pdf.showPage()
    pdf.save()
    return stream.getvalue()
