// Credencial real e validação da integração da CBS no demo (Contábil e Escrita > Créditos de CBS/IBS > Configurar,
// docs/fiscal/credencial_cbs.md), na raiz 11222333 (a única do demo):
//   - "Testar credencial" pela API contra a Receita simulada: teste ACEITA de agora (aparece também no Painel da CBS);
//   - uma validação da integração CONCLUIDA há dois dias na produção restrita, com os sete passos certos, os tempos, a
//     estimativa da Receita e respostas brutas fictícias (o que o relatório baixa);
//   - a troca para a Produção confirmada pelo usuário 1 depois da validação (a raiz do demo fica na Produção).
// Com --recusada, o último teste fica RECUSADA (para o print da credencial recusada; o demo tem uma raiz só).
// Depende do script_credencial_cbs.sql e dos dados de créditos de CBS/IBS (a configuração da raiz).
// Sozinho: DEMO_API=http://localhost:3030 node demo/dados/credencial_cbs.js [--limpar] [--recusada]
const u = require('./util');

const BASE = '11222333';
const MARCA = 'demo-credencial-';

async function temScript() {
	if (!await u.existeTabela('principal', 'cbs_validacao')) return false;
	const [l] = await u.sql('SELECT COUNT(*) qtd FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?', [`${u.PREFIXO}_principal`, 'credito_ibscbs_configuracao', 'CREDENCIAL_TESTE']);
	return l.qtd > 0;
}

async function limpar() {
	if (!await temScript()) return;
	const T = u.T;
	const ids = (await u.sql(`SELECT DISTINCT VALIDACAO_ID id FROM ${T('principal', 'cbs_validacao_passo')} WHERE TIQUETE LIKE ?`, [`${MARCA}%`])).map((l) => l.id);
	if (ids.length) {
		await u.sql(`DELETE FROM ${T('principal', 'cbs_validacao_passo')} WHERE VALIDACAO_ID IN (?)`, [ids]);
		await u.sql(`DELETE FROM ${T('principal', 'cbs_validacao')} WHERE ID IN (?)`, [ids]);
	}
	await u.sql(`UPDATE ${T('principal', 'credito_ibscbs_configuracao')} SET CREDENCIAL_TESTADA_EM = NULL, CREDENCIAL_TESTE = NULL, CREDENCIAL_TESTE_MENSAGEM = NULL,
		CREDENCIAL_VALIDADE = NULL, CREDENCIAL_VALIDADE_AVISADA = NULL, PRODUCAO_CONFIRMADA_EM = NULL, PRODUCAO_CONFIRMADA_POR = NULL WHERE CNPJ_BASE = ?`, [BASE]);
}

// Respostas brutas fictícias de cada passo (no formato da Receita, já sem token e sem URL assinada)
const CHAVE_COMPRA = '41261299888777000166550010000004211000042110';
const CHAVE_VENDA = '41261211222333000181550010000012341000012340';
function respostas(geradoEm, pa) {
	const arquivo = (extra) => JSON.stringify({ tiqueteSolicitacao: `${MARCA}${extra.api}`, ni: BASE, niConsumidor: `${BASE}000181`, geradoEm, apuracao: extra.apuracao });
	return {
		creditos: arquivo({ api: 'creditos', apuracao: [{ pa, creditos: [{ chave: CHAVE_COMPRA, documento: '55', cbs: { apurado: 9.45, apropriacao: { aApropriar: 9.45, apropriado: 0 } } }] }] }),
		debitos: arquivo({ api: 'debitos', apuracao: [{ pa, debitos: [{ chave: CHAVE_VENDA, documento: '55', cbs: { apurado: 18.9, extinto: 0, saldoDevedor: 18.9 } }] }] }),
		pagamentos: arquivo({ api: 'pagamentos', apuracao: [] }),
		recolhimentos: arquivo({ api: 'recolhimentos', apuracao: [] }),
		darf_pcont: JSON.stringify({ cdRetorno: 'DARF_GERADO', darf: { numeroDocumento: '07000000000000101', codigoBarras: '85860000000189000640700000000000000101202612201', linkDarfPDF: '[endereço omitido]' }, informacoesPagamento: { dataMaximaPagamento: u.dia(-2), valorDarfPrincipal: 18.9, valorDarfMulta: 0, valorDarfJuros: 0, valorDarfTotal: 18.9 } }),
		darf_rad: JSON.stringify({ cdRetorno: 'DARF_GERADO', darf: { numeroDocumento: '07000000000000102', codigoBarras: '85840000000945000640700000000000000102202612251', linkDarfPDF: '[endereço omitido]' }, informacoesPagamento: { dataMaximaPagamento: u.dia(3), valorDarfPrincipal: 10.45, valorDarfTotal: 10.45 } }),
	};
}

/** Validação concluída há dois dias: início às 09:10 e cada passo com o tempo real e o estimado. */
async function validacao() {
	const dia = u.dia(-2);
	const [ano, mes] = dia.split('-');
	const pa = `${mes}/${ano}`;
	const r = respostas(`${dia}T09:10:05-03:00`, pa);
	const hora = (min, seg) => `${dia} 09:${String(10 + min).padStart(2, '0')}:${String(seg).padStart(2, '0')}`;
	const id = await u.inserir('principal', 'cbs_validacao', [{ CNPJ_BASE: BASE, AMBIENTE: 'PRODUCAO_RESTRITA', SITUACAO: 'CONCLUIDA', INICIADA_EM: hora(0, 0), INICIADA_POR: 1, CONCLUIDA_EM: hora(11, 40) }]);
	const passo = (PASSO, ini, fim, seg, est, mensagem, resposta = null) => ({
		VALIDACAO_ID: id, PASSO, SITUACAO: 'OK', INICIO: ini, FIM: fim, SEGUNDOS: seg, ESTIMADO_SEGUNDOS: est, REGISTRO_ID: null,
		TIQUETE: `${MARCA}${PASSO}`, HTTP: 200, MENSAGEM: mensagem, RESPOSTA: resposta,
	});
	await u.inserir('principal', 'cbs_validacao_passo', [
		passo('token', hora(0, 0), hora(0, 1), 1, null, 'Aceita pela Receita. A Receita aceitou o ClientId e o ClientSecret.'),
		passo('creditos', hora(0, 1), hora(3, 16), 195, 120, 'Concluído em 195 s (estimativa da Receita: 120 s). Arquivo baixado, lido e gravado.', r.creditos),
		passo('debitos', hora(0, 2), hora(4, 2), 240, 180, 'Concluído em 240 s (estimativa da Receita: 180 s). Arquivo baixado, lido e gravado.', r.debitos),
		passo('pagamentos', hora(0, 3), hora(2, 33), 150, 120, 'Concluído em 150 s (estimativa da Receita: 120 s). Arquivo baixado, lido e gravado.', r.pagamentos),
		passo('recolhimentos', hora(0, 4), hora(2, 49), 165, 120, 'Concluído em 165 s (estimativa da Receita: 120 s). Arquivo baixado, lido e gravado.', r.recolhimentos),
		passo('darf_pcont', hora(4, 17), hora(8, 7), 230, 60, 'Concluído em 230 s (estimativa da Receita: 60 s). DARF gerado (de teste: sem título no contas a pagar).', r.darf_pcont),
		passo('darf_rad', hora(4, 18), hora(11, 40), 442, 60, 'Concluído em 442 s (estimativa da Receita: 60 s). DARF gerado (de teste: sem título no contas a pagar).', r.darf_rad),
	]);
	// Depois da validação, a raiz foi para a Produção com a confirmação do aviso da produção beta
	await u.sql(`UPDATE ${u.T('principal', 'credito_ibscbs_configuracao')} SET PRODUCAO_CONFIRMADA_EM = ?, PRODUCAO_CONFIRMADA_POR = 1 WHERE CNPJ_BASE = ?`, [`${dia} 09:30:00`, BASE]);
	return id;
}

async function gerar(ctx) {
	const avisar = (t) => { if (ctx && ctx.avisos) ctx.avisos.push(t); else console.warn(t); return 0; };
	if (!await temScript()) return avisar('Credencial da CBS: o banco demo não tem o script (aplique scripts_banco/script_credencial_cbs.sql)');
	const [conf] = await u.sql(`SELECT AMBIENTE FROM ${u.T('principal', 'credito_ibscbs_configuracao')} WHERE CNPJ_BASE = ? AND CLIENT_ID IS NOT NULL`, [BASE]);
	if (!conf) return avisar('Credencial da CBS: a raiz 11222333 está sem credencial (rode os dados de créditos de CBS/IBS antes)');
	const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('principal', 'cbs_validacao_passo')} WHERE TIQUETE LIKE ?`, [`${MARCA}%`]);
	if (ja.qtd > 0) return avisar('Credencial da CBS: já gerada no banco demo; use --limpar para gerar de novo');
	if (!ctx) await u.prepararApi();

	const id = await validacao();
	// Teste da credencial gravada pela API (Receita simulada): ACEITA, com o log de alterações
	const t = await u.api('POST', `/credito_ibscbs/configuracoes/${BASE}/testar`, {}, { tolerar: true });
	if (!t || t.resultado !== 'ACEITA') avisar(`Credencial da CBS: o teste da credencial não foi aceito (${t ? t.resultado : 'sem resposta'}); a Receita simulada está no ar?`);
	if (process.argv.includes('--recusada')) {
		await u.sql(`UPDATE ${u.T('principal', 'credito_ibscbs_configuracao')} SET CREDENCIAL_TESTADA_EM = NOW(), CREDENCIAL_TESTE = 'RECUSADA',
			CREDENCIAL_TESTE_MENSAGEM = 'A Receita não aceitou o ClientId e o ClientSecret. Gere uma nova credencial no portal e grave aqui.' WHERE CNPJ_BASE = ?`, [BASE]);
	}
	const texto = `teste ${process.argv.includes('--recusada') ? 'RECUSADA' : (t && t.resultado) || '?'}, validação nº ${id} concluída, produção confirmada`;
	if (ctx && ctx.contagem) ctx.contagem['Credencial da CBS'] = texto;
	else console.log('Credencial da CBS:', texto);
	return 1;
}

module.exports = { gerar, limpar };

if (require.main === module) {
	(async () => {
		try {
			if (process.argv.includes('--limpar')) { await limpar(); console.log('Credencial da CBS: dados do demo apagados'); }
			await gerar(null);
		} catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
	})();
}
