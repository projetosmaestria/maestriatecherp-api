// Painel da CBS no demo (Contábil e Escrita > Painel da CBS): deixa uma empresa em cada situação do semáforo, com o que
// os outros dados da CBS já gravaram (créditos, débitos, DARF e pagamentos):
//   - empresa 1 Crítico: os documentos "Cancelada no SAX com débito" e "Não emitida pelo SAX" e o DARF vencido dos
//     dados anteriores; com o parâmetro de 10 dias para o crédito travado, as notas "Aguardando o fornecedor" de mais
//     de 10 dias aparecem como travadas;
//   - empresa 2 Atenção: um DARF do saldo do período que vence amanhã, ainda sem baixa;
//   - empresa 3 (e as demais) Em dia.
// As buscas na Receita ficam em dia (uma busca concluída hoje de créditos, pagamentos e recolhimentos, como a busca
// diária), e a de débitos de hoje falhou depois da de ontem (o painel mostra a falha e a nova tentativa das 12:00).
// Depende de creditos_ibscbs, debitos_cbs, darf_cbs e pagamentos_cbs (rodam antes no gerar_dados.js) e do
// script_painel_cbs.sql. Rodar de novo (com --limpar) põe as buscas na data de hoje.
// Sozinho: DEMO_API=http://localhost:3030 node demo/dados/painel_cbs.js [--limpar]
const u = require('./util');

const BASE = '11222333';
const MARCA = 'demo-painel-';
const BUSCAS = [
	// [tabela, colunas fixas do filtro, API]
	['credito_ibscbs_consulta', { TRIBUTO: 'CBS', TIPO: 'API' }, 'CREDITOS'],
	['debito_cbs_consulta', {}, 'DEBITOS'],
	['cbs_pagamento_consulta', { API: 'PAGAMENTOS' }, 'PAGAMENTOS'],
	['cbs_pagamento_consulta', { API: 'RECOLHIMENTOS' }, 'RECOLHIMENTOS'],
];

async function limpar() {
	const T = u.T;
	if (!await u.existeTabela('principal', 'cbs_alerta_resumo')) return;
	for (const [tabela] of BUSCAS) {
		if (await u.existeTabela('principal', tabela)) await u.sql(`DELETE FROM ${T('principal', tabela)} WHERE CNPJ_BASE = ? AND TIQUETE LIKE ?`, [BASE, `${MARCA}%`]);
	}
	if (await u.existeTabela('principal', 'cbs_darf')) await u.sql(`DELETE FROM ${T('principal', 'cbs_darf')} WHERE CNPJ_BASE = ? AND TIQUETE LIKE ?`, [BASE, `${MARCA}%`]);
	await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET cbs_alerta_dias_credito_travado = NULL, cbs_alerta_dia_fechamento = NULL WHERE empresa_id = 1`);
	await u.sql(`UPDATE ${T('principal', 'credito_ibscbs_configuracao')} SET CREDENCIAL_RECUSADA_EM = NULL, CREDENCIAL_RECUSA_MENSAGEM = NULL, CREDENCIAL_RECUSA_AVISADA_EM = NULL WHERE CNPJ_BASE = ?`, [BASE]);
	await u.sql(`DELETE FROM ${T('principal', 'cbs_alerta_resumo')}`);
	await u.sql(`DELETE FROM ${T('principal', 'cbs_formato_novo')}`);
}

/** Cópia da linha modelo com as colunas trocadas (as demais vêm do modelo). */
async function clonar(tabela, id, campos) {
	const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND EXTRA NOT LIKE '%auto_increment%'`, [`${u.PREFIXO}_principal`, tabela])).map((x) => x.c);
	const valores = cols.map((c) => (campos[c] !== undefined ? '?' : `\`${c}\``));
	const params = cols.filter((c) => campos[c] !== undefined).map((c) => campos[c]);
	const r = await u.sql(`INSERT INTO ${u.T('principal', tabela)} (${cols.map((c) => `\`${c}\``).join(', ')}) SELECT ${valores.join(', ')} FROM ${u.T('principal', tabela)} WHERE ID = ?`, [...params, id]);
	return r.insertId;
}

/** Buscas da Receita em dia: hoje às 05:40/06:00 (débitos: ontem às 05:50 e a de hoje com erro). */
async function buscas(avisar) {
	const hoje = u.dia(0);
	const ontem = u.dia(-1);
	for (const [tabela, filtro, api] of BUSCAS) {
		if (!await u.existeTabela('principal', tabela)) { avisar(`Painel da CBS: sem a tabela ${tabela}`); continue; }
		const onde = Object.keys(filtro).map((c) => ` AND ${c} = ?`).join('');
		const [modelo] = await u.sql(`SELECT ID FROM ${u.T('principal', tabela)} WHERE CNPJ_BASE = ? AND SITUACAO = 'CONCLUIDA'${onde} ORDER BY ID DESC LIMIT 1`, [BASE, ...Object.values(filtro)]);
		if (!modelo) { avisar(`Painel da CBS: nenhuma busca de ${api} concluída para copiar (rode os dados da CBS antes)`); continue; }
		const hora = { CREDITOS: '05:40:00', DEBITOS: '05:50:00', PAGAMENTOS: '06:00:00', RECOLHIMENTOS: '06:00:00' }[api];
		const quando = api === 'DEBITOS' ? `${ontem} ${hora}` : `${hoje} ${hora}`;
		await clonar(tabela, modelo.ID, {
			...filtro, ORIGEM: 'AUTOMATICA', SITUACAO: 'CONCLUIDA', TIQUETE: `${MARCA}${api.toLowerCase()}-${quando.slice(0, 10)}`, SOLICITADA_EM: quando, CONCLUIDA_EM: quando.replace(/:00$/, ':45'),
			PROXIMA_VERIFICACAO: null, CODIGO_ERRO: null, MENSAGEM: null, USUARIO_ID: null,
		});
		if (api === 'DEBITOS') {
			await clonar(tabela, modelo.ID, {
				ORIGEM: 'AUTOMATICA', SITUACAO: 'ERRO', TIQUETE: `${MARCA}debitos-erro-${hoje}`, SOLICITADA_EM: `${hoje} ${hora}`, CONCLUIDA_EM: null, GERADO_EM: null, COBRE_DE: null, COBRE_ATE: null,
				DOCUMENTOS: 0, PROXIMA_VERIFICACAO: null, CODIGO_ERRO: 'INDISPONIVEL', MENSAGEM: 'A Receita respondeu com erro 503: Serviço temporariamente indisponível.', USUARIO_ID: null,
			});
		}
	}
}

async function gerar(ctx) {
	const avisar = (t) => { if (ctx && ctx.avisos) ctx.avisos.push(t); else console.warn(t); return 0; };
	if (!await u.existeTabela('principal', 'cbs_alerta_resumo')) return avisar('Painel da CBS: o banco demo não tem as tabelas (aplique scripts_banco/script_painel_cbs.sql)');
	const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('principal', 'credito_ibscbs_consulta')} WHERE CNPJ_BASE = ? AND TIQUETE LIKE ?`, [BASE, `${MARCA}%`]);
	if (ja.qtd > 0) return avisar('Painel da CBS: já gerado no banco demo; use --limpar para gerar de novo');
	if (!ctx) await u.prepararApi();

	// Parâmetros pela API (Empresas > Parâmetros da empresa > Contábil: alertas da CBS)
	await u.api('PUT', '/parametros_sistema/empresa/1', { cbs_alerta_dias_credito_travado: 10, cbs_alerta_dia_fechamento: 10 });
	await buscas(avisar);

	// Empresa 2 em Atenção: DARF do saldo do período vencendo amanhã, sem baixa
	const [modelo] = await u.sql(`SELECT ID FROM ${u.T('principal', 'cbs_darf')} WHERE CNPJ_BASE = ? AND TIPO = 'CONTRIBUINTE' ORDER BY ID DESC LIMIT 1`, [BASE]);
	if (modelo) {
		await clonar('cbs_darf', modelo.ID, {
			FILIAL: 2, SITUACAO: 'GERADO', AMBIENTE: 'PRODUCAO', TIQUETE: `${MARCA}darf-vencendo`, VENCIMENTO: u.dia(1), VALOR_PEDIDO: 148.9, VALOR_PRINCIPAL: 148.9, VALOR_MULTA: 0, VALOR_JUROS: 0,
			VALOR_TOTAL: 148.9, NUMERO_DARF: '07123456789012345', PAGAR_ID: null, ANEXO_ID: null, SUBSTITUI_ID: null, MOTIVO_SUBSTITUICAO: null, PAGO_RECEITA_EM: null, ALERTA_EM: null,
			CODIGO_ERRO: null, MENSAGEM: null, PROXIMA_VERIFICACAO: null,
		});
	} else avisar('Painel da CBS: nenhum DARF do saldo do período para copiar (rode demo/dados/darf_cbs.js antes)');

	const painel = (await u.api('GET', '/painel_cbs')).data;
	const situacao = (f) => (painel.empresas.find((e) => e.filial === f) || {}).semaforo;
	const esperado = { 1: 'CRITICO', 2: 'ATENCAO', 3: 'EM_DIA' };
	for (const [f, s] of Object.entries(esperado)) if (situacao(Number(f)) !== s) avisar(`Painel da CBS: a empresa ${f} ficou em ${situacao(Number(f))}, e não em ${s}`);
	const texto = `${painel.resumo.criticos} crítica(s), ${painel.resumo.atencao} em atenção e ${painel.resumo.em_dia} em dia`;
	if (ctx && ctx.contagem) ctx.contagem['Painel da CBS'] = texto;
	else console.log('Painel da CBS:', texto);
	return painel.empresas.length;
}

module.exports = { gerar, limpar };

if (require.main === module) {
	(async () => {
		try {
			if (process.argv.includes('--limpar')) { await limpar(); console.log('Painel da CBS: dados do demo apagados'); }
			await gerar(null);
		} catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
	})();
}
