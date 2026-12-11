/*
 * E-mail do orçamento, pedido, OS e contrato de venda ("Enviar por e-mail"), montado com os dados do modelo de documento
 * (services/documentos/provedores/venda.js, carregar → dados). Todo texto vindo do banco é escapado.
 *
 *   html(dados, { link, assinatura, logoCid })   corpo em HTML (formato "HTML" da conta)
 *   texto(dados, { link, assinatura })           corpo em texto simples (formato "Texto" da conta; "MATRICIAL" no desktop)
 *
 * O e-mail não leva custo, margem nem dado interno: cliente, itens com preço, totais, condições de pagamento, validade,
 * observações e o contato do vendedor (as mesmas informações da impressão do orçamento).
 */

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = (v) => Number(v) || 0;
const moeda = (v) => n(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const qtd = (v) => n(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const dataBr = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) && String(v) > '1900-01-01' ? String(v).slice(0, 10).split('-').reverse().join('/') : '');
const linhasHtml = (t) => esc(t).replace(/\r?\n/g, '<br>');

/** Nome do documento para o cliente: "orçamento", "pedido", "ordem de serviço"... */
function nomeDocumento(dados) {
	const tipo = String((dados.documento && dados.documento.tipo) || 'Orçamento').trim();
	return tipo || 'Orçamento';
}

function resumoTotais(dados) {
	const t = dados.totais || {};
	const linhas = [];
	if (n(t.produtos_bruto)) linhas.push(['Produtos', t.produtos_bruto]);
	if (n(t.servicos_bruto)) linhas.push(['Serviços', t.servicos_bruto]);
	const descontos = n(t.desconto_produtos) + n(t.desconto_servicos);
	if (descontos) linhas.push(['Descontos', -descontos]);
	if (n(t.frete)) linhas.push(['Frete', t.frete]);
	if (n(t.seguro)) linhas.push(['Seguro', t.seguro]);
	if (n(t.outras_despesas)) linhas.push(['Outras despesas', t.outras_despesas]);
	if (n(t.ipi)) linhas.push(['IPI', t.ipi]);
	if (n(t.icms_st)) linhas.push(['ICMS ST', t.icms_st]);
	return { linhas, total: n(t.geral) };
}

function html(dados, { link = '', assinatura = '', logoCid = '' } = {}) {
	const d = dados.documento || {};
	const emp = dados.empresa || {};
	const cli = dados.cliente || {};
	const vend = dados.vendedor || {};
	const nome = nomeDocumento(dados);
	const azul = '#375265';
	const cel = 'padding:8px 10px;border-bottom:1px solid #e5e9ef;';
	const itens = [...(dados.itens || []), ...(dados.servicos || [])];
	const { linhas, total } = resumoTotais(dados);

	const tabelaItens = itens.length ? `
		<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:13px;margin:8px 0 16px">
			<thead><tr style="background:#f3f6f9;color:#4a5a6a;text-align:left">
				<th style="${cel}">Item</th><th style="${cel}text-align:right">Qtd.</th><th style="${cel}text-align:right">Unitário</th><th style="${cel}text-align:right">Total</th>
			</tr></thead>
			<tbody>${itens.map((i) => `<tr>
				<td style="${cel}">${esc(i.descricao)}${i.complemento ? `<br><span style="color:#6b7a89;font-size:12px">${esc(i.complemento)}</span>` : ''}</td>
				<td style="${cel}text-align:right;white-space:nowrap">${qtd(i.quantidade)} ${esc(i.unidade)}</td>
				<td style="${cel}text-align:right;white-space:nowrap">${moeda(i.unitario_liquido || i.unitario)}</td>
				<td style="${cel}text-align:right;white-space:nowrap">${moeda(i.total)}</td>
			</tr>`).join('')}</tbody>
		</table>` : '';

	const tabelaTotais = `
		<table role="presentation" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:13px;margin:0 0 16px auto">
			${linhas.map(([rotulo, valor]) => `<tr><td style="padding:3px 16px 3px 0;color:#4a5a6a">${rotulo}</td><td style="padding:3px 0;text-align:right">${moeda(valor)}</td></tr>`).join('')}
			<tr><td style="padding:6px 16px 0 0;font-weight:bold">Total</td><td style="padding:6px 0 0;text-align:right;font-weight:bold;font-size:16px;color:${azul}">${moeda(total)}</td></tr>
		</table>`;

	const parcelas = (dados.parcelas || []).length ? `
		<p style="margin:0 0 4px;font-weight:bold">Condições de pagamento</p>
		<p style="margin:0 0 16px">${(dados.parcelas || []).map((p) => `${p.numero}ª ${dataBr(p.vencimento)} ${moeda(p.valor)}${p.tipo_recebimento ? ` (${esc(p.tipo_recebimento)})` : ''}`).join('<br>')}</p>`
		: (d.forma_pagamento ? `<p style="margin:0 0 16px"><b>Pagamento:</b> ${esc(d.forma_pagamento)}</p>` : '');

	const infos = [
		d.validade && dataBr(d.validade) ? `<b>Válido até:</b> ${dataBr(d.validade)}` : '',
		d.previsao_entrega && dataBr(d.previsao_entrega) ? `<b>Previsão de entrega:</b> ${dataBr(d.previsao_entrega)}` : '',
		d.tipo_frete ? `<b>Frete:</b> ${esc(d.tipo_frete)}` : '',
	].filter(Boolean);

	const contatoVendedor = [vend.nome && esc(vend.nome), vend.celular || vend.telefone ? esc(vend.celular || vend.telefone) : '', vend.email ? esc(vend.email) : ''].filter(Boolean);

	return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(nome)} ${esc(d.numero)}</title></head>
<body style="margin:0;padding:0;background:#f3f6f9">
<div style="max-width:640px;margin:0 auto;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1f2a37;line-height:1.5">
	<div style="background:#fff;border-radius:12px;padding:20px 20px 8px">
		${logoCid ? `<p style="margin:0 0 12px"><img src="cid:${esc(logoCid)}" alt="${esc(emp.nome_fantasia)}" style="max-height:60px;max-width:220px"></p>` : `<p style="margin:0 0 12px;font-size:18px;font-weight:bold;color:${azul}">${esc(emp.nome_fantasia || emp.razao_social)}</p>`}
		<p style="margin:0 0 12px">Olá${cli.nome ? `, ${esc(cli.apelido || cli.nome)}` : ''}!</p>
		<p style="margin:0 0 16px">Segue ${/^(ordem|devolu)/i.test(nome) ? 'a' : 'o'} <b>${esc(nome.toLowerCase())} nº ${esc(d.numero)}</b>${d.data_emissao ? ` de ${dataBr(d.data_emissao)}` : ''}.</p>
		${link ? `<p style="margin:0 0 16px"><a href="${esc(link)}" style="background:${azul};color:#fff;padding:11px 20px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:bold">Ver ${esc(nome.toLowerCase())} online</a></p>
		<p style="margin:0 0 16px;color:#6b7a89;font-size:12px">Se o botão não abrir, copie este endereço no navegador:<br>${esc(link)}</p>` : ''}
		${tabelaItens}
		${tabelaTotais}
		${parcelas}
		${infos.length ? `<p style="margin:0 0 16px">${infos.join('<br>')}</p>` : ''}
		${d.observacoes ? `<p style="margin:0 0 4px;font-weight:bold">Observações</p><p style="margin:0 0 16px">${linhasHtml(d.observacoes)}</p>` : ''}
		${contatoVendedor.length ? `<p style="margin:0 0 16px;color:#4a5a6a">Dúvidas? Fale com ${contatoVendedor.join(' · ')}</p>` : ''}
		${assinatura ? `<p style="margin:0 0 16px;border-top:1px solid #e5e9ef;padding-top:12px">${linhasHtml(assinatura)}</p>` : ''}
	</div>
	<p style="margin:12px 0 0;text-align:center;color:#8a97a5;font-size:11px">${esc([emp.razao_social, emp.cnpj ? `CNPJ ${emp.cnpj}` : '', emp.cidade_uf, emp.telefone].filter(Boolean).join(' · '))}</p>
</div>
</body></html>`;
}

function texto(dados, { link = '', assinatura = '' } = {}) {
	const d = dados.documento || {};
	const cli = dados.cliente || {};
	const vend = dados.vendedor || {};
	const nome = nomeDocumento(dados);
	const { linhas, total } = resumoTotais(dados);
	const itens = [...(dados.itens || []), ...(dados.servicos || [])];
	const partes = [
		`Olá${cli.nome ? `, ${cli.apelido || cli.nome}` : ''}!`,
		'',
		`Segue ${/^(ordem|devolu)/i.test(nome) ? 'a' : 'o'} ${nome.toLowerCase()} nº ${d.numero}${d.data_emissao ? ` de ${dataBr(d.data_emissao)}` : ''}.`,
	];
	if (link) partes.push('', `Veja online: ${link}`);
	if (itens.length) {
		partes.push('', 'Itens:');
		itens.forEach((i) => partes.push(`- ${i.descricao}: ${qtd(i.quantidade)} ${i.unidade || ''} x ${moeda(i.unitario_liquido || i.unitario)} = ${moeda(i.total)}`.replace(/\s+x/, ' x')));
	}
	partes.push('');
	linhas.forEach(([rotulo, valor]) => partes.push(`${rotulo}: ${moeda(valor)}`));
	partes.push(`Total: ${moeda(total)}`);
	if ((dados.parcelas || []).length) {
		partes.push('', 'Condições de pagamento:');
		dados.parcelas.forEach((p) => partes.push(`${p.numero}ª ${dataBr(p.vencimento)} ${moeda(p.valor)}${p.tipo_recebimento ? ` (${p.tipo_recebimento})` : ''}`));
	} else if (d.forma_pagamento) partes.push('', `Pagamento: ${d.forma_pagamento}`);
	if (d.validade && dataBr(d.validade)) partes.push('', `Válido até: ${dataBr(d.validade)}`);
	if (d.observacoes) partes.push('', 'Observações:', d.observacoes);
	const contato = [vend.nome, vend.celular || vend.telefone, vend.email].filter(Boolean);
	if (contato.length) partes.push('', `Dúvidas? Fale com ${contato.join(' · ')}`);
	if (assinatura) partes.push('', '--', assinatura);
	return partes.join('\n');
}

module.exports = { html, texto, nomeDocumento };
