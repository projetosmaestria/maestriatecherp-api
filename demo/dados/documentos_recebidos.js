// Documentos fiscais recebidos (MD-e e Distribuição DF-e) no demo — tudo fictício, com o simulador da SEFAZ
// (demo/sefaz_dfe_simulado.js, porta 3092; a API demo aponta DFE_URL_* para ele). Nenhum certificado real: os A1 são
// gerados na hora (autoassinados, "AC FICTICIA").
//   - empresa 1: certificado fictício, processada pela web (homologação, busca automática e CT-e ligados); "Buscar agora"
//     pela API traz NF-e (resumos, duas completas, uma cancelada) e CT-e (um cancelado); manifestações reais pela API:
//     ciência (a da nota antiga, com a conclusiva perto de vencer, entra como do desktop: fora dos 10 dias a SEFAZ recusa), confirmação com o XML completo, desconhecimento, operação não
//     realizada (com justificativa) e um CT-e em desacordo;
//   - empresa 2: processada pelo desktop, com certificado fictício vencendo em 20 dias (aviso do sino) e documentos como o
//     desktop deixa (sem XML na web, evento do desktop);
//   - empresa 3: com a Qive ativa (fica fora da web, com o motivo na tela).
// Sozinho: DEMO_API=http://localhost:3030 node demo/dados/documentos_recebidos.js [--limpar]
const u = require('./util');
const certificado = require('../../services/fiscal/dfe/certificado');

const SENHA_CERTIFICADO = 'Demo@2026';

async function limpar() {
	const T = u.T;
	const ids = (await u.sql(`SELECT ID FROM ${T('principal', 'nfe_destinadas')} WHERE EMPRESA IN (1, 2, 3)`)).map((l) => l.ID);
	if (ids.length) {
		const lista = ids.join(',');
		await u.sql(`DELETE FROM ${T('principal', 'xml_manifesto_nfe')} WHERE ID_NFE_DESTINADAS IN (${lista})`);
		await u.sql(`DELETE FROM ${T('principal', 'eve_manifesto')} WHERE ID_NFE_DESTINADAS IN (${lista})`);
		await u.sql(`DELETE FROM ${T('principal', 'cte_destinadas_documentos')} WHERE CTE_DESTINADA_ID IN (${lista})`);
		await u.sql(`DELETE FROM ${T('principal', 'nfe_destinadas')} WHERE ID IN (${lista})`);
	}
	if (await u.existeTabela('principal', 'dfe_configuracao')) await u.sql(`DELETE FROM ${T('principal', 'dfe_configuracao')} WHERE FILIAL IN (1, 2, 3)`);
	await u.sql(`UPDATE ${T('principal', 'param_nfe')} SET ULTIMO_NSU_NFE = 0, MAX_NSU_NFE = NULL, DATA_ULTIMA_CONSULTA_NSU_NFE = NULL, DATA_BLOQUEIO_NSU_NFE = NULL WHERE FILIAL IN (1, 2, 3)`);
	await u.sql(`UPDATE ${T('principal', 'param_cte')} SET ULTIMO_NSU_CTE = 0 WHERE FILIAL IN (1, 2, 3)`);
	if (await u.existeTabela('principal', 'integracao_qive')) await u.sql(`DELETE FROM ${T('principal', 'integracao_qive')} WHERE EMPRESA_ID = 3 AND API_ID = 'demo-ficticio'`);
}

async function gerar(ctx) {
	const T = u.T;
	if (!await u.existeTabela('principal', 'dfe_configuracao')) {
		const aviso = 'documentos recebidos: o banco demo não tem dfe_configuracao (aplique scripts_banco/script_manifesto_destinatario.sql)';
		if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
		return 0;
	}
	const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'nfe_destinadas')} WHERE EMPRESA = 1`);
	if (ja.qtd > 0) {
		const aviso = 'documentos recebidos: já existem no banco demo; use --limpar para gerar de novo';
		if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
		return 0;
	}
	if (!ctx) await u.prepararApi();

	// Empresas 2 e 3 precisam existir (o gerador base cria a 1; as demais vêm de outros geradores)
	const empresas = new Set((await u.sql(`SELECT FILIAL FROM ${T('principal', 'empresas')}`)).map((l) => Number(l.FILIAL)));

	// Empresa 1: certificado fictício e processada pela web
	const c1 = certificado.gerarFicticio({ razao: 'COMERCIAL EXEMPLO LTDA', cnpj: '11222333000181', senha: SENHA_CERTIFICADO, diasValidade: 300 });
	await u.api('POST', '/dfe/empresas/1/certificado', { arquivo: c1.pfx.toString('base64'), senha: SENHA_CERTIFICADO });
	await u.api('PUT', '/dfe/empresas/1', { processado_por: 'WEB', ambiente: 2, agendado: 'S', consultar_cte: 'S', prazos_reduzidos: 'N' });
	await u.api('POST', '/dfe/empresas/1/testar', {});
	await u.api('POST', '/dfe/empresas/1/buscar', {});

	// Manifestações pela API (ordem de emissão: mais recentes primeiro)
	const docs = (await u.api('GET', '/dfe/documentos?empresa=1&limit=100&ordem=' + encodeURIComponent(JSON.stringify([{ campo: 'emissao', ordem: 'asc' }])))).data;
	const nfe = docs.filter((d) => d.tipo === 'NFE' && d.situacao === 'A' && d.situacao_manifesto === 0);
	const cte = docs.filter((d) => d.tipo === 'CTE' && d.situacao === 'A' && d.situacao_manifesto === 0);
	const pegar = (lista, filtro) => { const i = lista.findIndex(filtro); return i < 0 ? null : lista.splice(i, 1)[0]; };
	// a mais antiga (emitida há ~85 dias): ciência com a conclusiva perto de vencer
	const antiga = nfe.shift();
	const confirmar = pegar(nfe, (d) => d.prazos && d.prazos.dias_ciencia !== null);
	const desconhecer = nfe.pop();
	const naoRealizada = nfe.pop();
	const ciencia2 = nfe.pop();
	// A ciência só é aceita até 10 dias da autorização (NT 2020.001, rejeição 596): a da nota antiga entra como registrada
	// pelo SAX desktop na época (2 dias depois da autorização), para a tela mostrar a conclusiva perto de vencer
	if (antiga) {
		const quando = new Date(new Date(String(antiga.autorizacao || antiga.emissao).replace(' ', 'T')).getTime() + 2 * 86400000);
		const dia = `${quando.getFullYear()}-${String(quando.getMonth() + 1).padStart(2, '0')}-${String(quando.getDate()).padStart(2, '0')}`;
		await u.sql(`INSERT INTO ${T('principal', 'eve_manifesto')} (ID_NFE_DESTINADAS, STATUS, EVENTO, DESCR_EVENTO, MSG_RETORNO, DATA_EVENTO, PROTOCOLO)
			VALUES (?, 135, 210210, 'Ciencia da Operacao', 'Evento registrado e vinculado a NF-e', ?, 900000000000998)`, [antiga.id, dia]);
		await u.sql(`UPDATE ${T('principal', 'nfe_destinadas')} SET SITUACAO_MANIFESTO = 2 WHERE ID = ?`, [antiga.id]);
	}
	if (confirmar) {
		// nota com a ciência já vencida: a confirmação libera o XML completo
		await u.api('POST', '/dfe/documentos/manifestar', { ids: [confirmar.id], evento: 'confirmacao' });
		await u.api('POST', `/dfe/documentos/${confirmar.id}/xml_completo`, {});
	}
	if (desconhecer) await u.api('POST', '/dfe/documentos/manifestar', { ids: [desconhecer.id], evento: 'desconhecimento' });
	if (naoRealizada) await u.api('POST', '/dfe/documentos/manifestar', { ids: [naoRealizada.id], evento: 'nao_realizada', justificativa: 'Pedido cancelado com o fornecedor antes do envio da mercadoria.' });
	if (ciencia2) await u.api('POST', `/dfe/documentos/${ciencia2.id}/xml_completo`, { ciencia: true });
	if (cte.length) await u.api('POST', '/dfe/documentos/manifestar', { ids: [cte[cte.length - 1].id], evento: 'desacordo', justificativa: 'Valor do frete diferente da tabela combinada com a transportadora.' });

	// Empresa 2: desktop, certificado fictício vencendo em 20 dias e documentos como o desktop grava
	if (empresas.has(2)) {
		const inicio = new Date(Date.now() - 345 * 86400000);
		const c2 = certificado.gerarFicticio({ razao: 'COMERCIAL EXEMPLO LTDA', cnpj: '11222333000262', senha: SENHA_CERTIFICADO, diasValidade: 365, inicio });
		await u.api('POST', '/dfe/empresas/2/certificado', { arquivo: c2.pfx.toString('base64'), senha: SENHA_CERTIFICADO });
		const sim = require('../sefaz_dfe_simulado');
		const exemplo = sim.documentosDe('11222333000262').nfe.slice(0, 3);
		for (const [i, d] of exemplo.entries()) {
			const r = await u.sql(`INSERT INTO ${T('principal', 'nfe_destinadas')} (EMPRESA, CHAVE_NFE, CNPJ, NOME, IE, DATA_EMISSAO, ENT_SAI, VALOR_NFE, SITUACAO_NFE, NSU, PROTOCOLO,
				SITUACAO_MANIFESTO, DATA_CONSULTA, XML, TIPO_NFE) VALUES (2, ?, ?, ?, ?, ?, 'S', ?, 'A', ?, ?, ?, ?, '', 'NFE')`,
			[d.chave, d.emit.cnpj, d.emit.nome, d.emit.ie, u.dia(-(i + 2)), d.valor, i + 1, d.protocolo, i === 0 ? 1 : 0, u.dia(-(i + 2))]);
			if (i === 0) {
				await u.sql(`INSERT INTO ${T('principal', 'eve_manifesto')} (ID_NFE_DESTINADAS, STATUS, EVENTO, DESCR_EVENTO, MSG_RETORNO, DATA_EVENTO, PROTOCOLO)
					VALUES (?, 135, 210200, 'Confirmacao da Operacao', 'Evento registrado e vinculado a NF-e', ?, 900000000000999)`, [r.insertId, u.dia(-1)]);
			}
		}
	}

	// Empresa 3: Qive ativa (fica fora da web)
	if (empresas.has(3) && await u.existeTabela('principal', 'integracao_qive')) {
		await u.sql(`INSERT INTO ${T('principal', 'integracao_qive')} (EMPRESA_ID, ATIVO, INTEGRACAO_AUTOMATICA, HOMOLOGACAO, API_ID, API_KEY) VALUES (3, 'S', 'N', 'S', 'demo-ficticio', 'chave-ficticia-demo')`);
	}

	const [r] = await u.sql(`SELECT COUNT(*) qtd, SUM(TIPO_NFE = 'CTE') cte, (SELECT COUNT(*) FROM ${T('principal', 'eve_manifesto')} e JOIN ${T('principal', 'nfe_destinadas')} n ON n.ID = e.ID_NFE_DESTINADAS WHERE n.EMPRESA IN (1, 2)) eventos
		FROM ${T('principal', 'nfe_destinadas')} WHERE EMPRESA IN (1, 2)`);
	if (ctx && ctx.contagem) ctx.contagem['Documentos recebidos (total/CT-e/eventos)'] = `${r.qtd}/${r.cte}/${r.eventos}`;
	else console.log('Documentos recebidos:', r);
	return Number(r.qtd) || 0;
}

module.exports = { gerar, limpar };

if (require.main === module) {
	(async () => {
		try {
			if (process.argv.includes('--limpar')) { await limpar(); console.log('Documentos recebidos: dados do demo apagados'); }
			await gerar(null);
			if (u.falhas.length) console.warn(u.falhas);
		} catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
	})();
}
