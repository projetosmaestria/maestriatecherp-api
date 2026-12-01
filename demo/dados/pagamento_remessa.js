// Pagamentos por remessa (Financeiro > Pagamentos > Pagamentos por remessa): conta Sicredi fictícia com convênio, tipo de
// pagamento "Remessa Sicredi", fornecedores com chave PIX, conta Itaú (TED), conta Sicredi (crédito) e sem dados, títulos
// prontos (PIX, TED, boleto, crédito), pendentes (sem dados, vencido, boleto com valor diferente, aguardando aprovação),
// uma remessa enviada com retorno (agendado, pago com baixa, recusado), uma aguardando liberação e um cancelamento.
// Tudo pela API demo, para o histórico ter as alterações reais. Tudo fictício. Reexecutável sobre bancos recém-criados.
const u = require('./util');
const boleto = require('../../services/financeiro/remessa_pagamento/boleto');

const troca = (linha, ini, texto) => linha.slice(0, ini - 1) + texto + linha.slice(ini - 1 + texto.length);
const ddmmaaaa = (iso) => iso.slice(8, 10) + iso.slice(5, 7) + iso.slice(0, 4);
const util = (n) => { const d = new Date(`${u.dia(n)}T12:00:00`); while ([0, 6].includes(d.getDay())) d.setDate(d.getDate() + 1); return d.toLocaleDateString('sv-SE'); };

function codigoBarras(banco, valor, venc, livre) {
	const fator = 1000 + Math.round((Date.parse(`${venc}T00:00:00Z`) - Date.parse('2025-02-22T00:00:00Z')) / 86400000);
	const sem = `${banco}9${String(fator).padStart(4, '0')}${String(Math.round(valor * 100)).padStart(10, '0')}${livre}`;
	return sem.slice(0, 4) + boleto.dvGeral(sem) + sem.slice(4);
}

/** Retorno fictício do banco a partir da remessa: ocorrência por "seu número" (A e J), com data/valor real no pago. */
function retornoDe(conteudo, ocorrencias, pagoEm) {
	return conteudo.split('\r\n').filter(Boolean).map((l) => {
		if (l[7] === '0') return troca(l, 143, '2');
		if (l[7] !== '3' || !['A', 'J'].includes(l[13])) return l;
		const seu = l[13] === 'A' ? l.slice(73, 93).trim() : l.slice(182, 202).trim();
		const oc = ocorrencias[seu];
		if (!oc) return l;
		let n = troca(l, 231, oc.padEnd(10, ' '));
		if (oc === '00' && l[13] === 'J') n = troca(n, 145, ddmmaaaa(pagoEm));
		if (oc === '00' && l[13] === 'A') n = troca(troca(n, 155, ddmmaaaa(pagoEm)), 163, l.slice(119, 134));
		return n;
	}).join('\r\n') + '\r\n';
}

async function gerar(ctx) {
	const T = u.T;
	if (!(await u.existeTabela('financeiro', 'pagamento_convenio'))) { ctx.avisos.push('Pagamentos por remessa: rode o script_pagamento_remessa.sql na demo.'); return; }

	// Conta Sicredi da empresa 1 e o tipo de pagamento ligado ao convênio
	const conta = await u.inserir('financeiro', 'ct_mvto', [{ FILIAL: 1, NOME: 'Sicredi Matriz (pagamentos)', BANCO: '748-X', AGENCIA: '0718', CONTA: '45981-3', TITULAR: 'Comercial Exemplo Ltda', TIPO_CONTA: 'B', ATIVA: 'S' }]);
	const [mt] = await u.sql(`SELECT IFNULL(MAX(CODIGO), 0) + 1 AS c FROM ${T('financeiro', 'tip_rece')}`);
	await u.inserir('financeiro', 'tip_rece', [{ FILIAL: 1, CODIGO: mt.c, NOME: 'Remessa Sicredi' }]);
	const tipo = mt.c;
	const conv = await u.api('POST', '/pagamento_remessa/convenios', { conta_id: conta, convenio: '0718', tipos: [tipo], liberacao: 'M', horario_corte: '15:00', canal: 'IB' });

	// Fornecedores fictícios com dados de pagamento (os 4 primeiros da demo, que nascem sem conta nem PIX)
	const forns = await u.sql(`SELECT CODIGO, CNPJ FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 6`);
	const [fPix, fTed, fCred, fBol, fSem, fPix2] = forns.map((f) => f.CODIGO);
	await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET CHAVE_PIX = 'financeiro@cimentex.exemplo.com.br', BANCO = '', AGENCIA = '', CONTA = '' WHERE CODIGO = ?`, [fPix]);
	await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET CHAVE_PIX = '', BANCO = '341-7', AGENCIA = '0113', CONTA = '97454-7', NOME_TITULAR_CONTA = '' WHERE CODIGO = ?`, [fTed]);
	await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET CHAVE_PIX = '', BANCO = '748-X', AGENCIA = '0718', CONTA = '95000-1' WHERE CODIGO = ?`, [fCred]);
	await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET CHAVE_PIX = '', BANCO = '', AGENCIA = '', CONTA = '' WHERE CODIGO IN (?, ?)`, [fBol, fSem]);
	await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET CHAVE_PIX = '4c7d2e1a-9b3f-4a6e-8d21-5f0c3b7a9e14', BANCO = '', AGENCIA = '', CONTA = '' WHERE CODIGO = ?`, [fPix2]);
	await u.api('PUT', `/pagamento_remessa/fornecedor/${fPix}`, { pix_tipo: 'EMAIL', tipo_conta: 'CC' });
	await u.api('PUT', `/pagamento_remessa/fornecedor/${fTed}`, { tipo_conta: 'CC' });
	await u.api('PUT', `/pagamento_remessa/fornecedor/${fPix2}`, { pix_tipo: 'ALEATORIA' });

	// Títulos da empresa 2 (sem alçada), liberados para pagamento, com vencimentos nos próximos dias
	const [base] = await u.sql(`SELECT CENTRO_CUSTO, DEPART FROM ${T('financeiro', 'ct_pagar')} WHERE CENTRO_CUSTO > 0 LIMIT 1`);
	const titulo = async (forn, doc, valor, venc, liberado = 'S') => u.inserir('financeiro', 'ct_pagar', [{
		FILIAL: 2, DOCUMENTO: doc, FORNECEDOR: forn, VALOR: valor, VENCIMENTO: venc, DATA_LANCAMENTO: u.dia(-3), TIPO_PAGAMENTO: tipo,
		CENTRO_CUSTO: (base && base.CENTRO_CUSTO) || 0, DEPART: (base && base.DEPART) || 0, PARCELA: 1, LIBERADO_PAGAMENTO: liberado,
		HISTORICO: 'Título de exemplo da remessa de pagamento', COMPETENCIA: `${u.dia(0).slice(5, 7)}/${u.dia(0).slice(0, 4)}`,
	}]);
	const v = [util(3), util(4), util(5), util(6), util(8), util(10)];
	// Remessa 1 (enviada, com retorno): PIX agendado, TED recusada, boleto pago
	const t1 = await titulo(fPix, 'NF 4521/1', 3480.5, v[0]);
	const t2 = await titulo(fTed, 'NF 8810/2', 12750, v[1]);
	const t3 = await titulo(fBol, 'NF 1203/1', 1890.4, v[2]);
	await u.api('PUT', `/pagamento_remessa/titulo/${t3}/boleto`, { linha: boleto.codigoBarrasParaLinhaDigitavel(codigoBarras('001', 1890.4, v[2], '0000002819136009662813131')) });
	const r1 = await u.api('POST', '/pagamento_remessa/gerar', { convenio: conv.id, codigos: [t1, t2, t3] });
	await u.api('POST', `/pagamento_remessa/${r1.remessa.id}/liberar`);
	const a1 = await u.api('GET', `/pagamento_remessa/${r1.remessa.id}/arquivo?formato=json`);
	const itens = (await u.api('GET', `/pagamento_remessa/${r1.remessa.id}`)).itens;
	const seu = (t) => itens.find((i) => i.codigo === t).seu_numero;
	await u.api('POST', '/pagamento_remessa/retorno', { nome: '07180911.RET', conteudo: retornoDe(a1.conteudo, { [seu(t1)]: 'BD', [seu(t2)]: 'AL', [seu(t3)]: '00' }, v[2]) });

	// Remessa 2 (aguardando liberação): crédito em conta Sicredi e PIX por chave aleatória
	const t4 = await titulo(fCred, 'NF 3377/1', 960, v[3]);
	const t5 = await titulo(fPix2, 'Contrato 15/2026', 5200, v[4]);
	await u.api('POST', '/pagamento_remessa/gerar', { convenio: conv.id, codigos: [t4, t5] });

	// Cancelamento do PIX agendado (o fornecedor pediu para trocar a data): remessa 999 aguardando liberação
	await u.api('POST', '/pagamento_remessa/cancelar', { codigos: [t1] });

	// Pendentes em "Títulos a enviar": sem dados, vencido, boleto com valor diferente e aguardando aprovação
	await titulo(fSem, 'NF 7004/1', 430.15, v[5]);
	await titulo(fPix, 'NF 4490/3', 715, u.dia(-2));
	const t8 = await titulo(fBol, 'NF 1250/1', 2100, v[5]);
	await u.api('PUT', `/pagamento_remessa/titulo/${t8}/boleto`, { linha: boleto.codigoBarrasParaLinhaDigitavel(codigoBarras('237', 2150, v[5], '3381286008267713577000063')) });
	await titulo(fTed, 'NF 8840/1', 6300, v[5], 'N');

	// Colaborador fictício 2 só consulta (1024.01): print do modal de convênios "somente consulta" e dos avisos de permissão
	const [temConsulta] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = 2 AND OPCOES = '1024.01'`);
	if (!temConsulta.qtd) await u.inserir('principal', 'permissoes', [{ VENDEDOR: 2, OPCOES: '1024.01' }]);

	// Feriado municipal de exemplo
	await u.api('POST', '/pagamento_remessa/feriados', { data: `${u.dia(0).slice(0, 4)}-12-08`, descricao: 'Imaculada Conceição (feriado municipal de exemplo)', filial: 0 });
	ctx.contagem['pagamentos por remessa'] = 3;
}

module.exports = { gerar };
