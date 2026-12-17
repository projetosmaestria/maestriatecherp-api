const { b, T, texto, n, semTabela } = require('./comum');
const convenios = require('./convenio');
const registro = require('./registro');

/*
 * Boleto registrado no banco quando o título a receber é excluído (chamado 52462).
 *
 * Desktop (FINANCEIRO/RECEBER.pas e u_consultaReceber.pas, btnExcluirClick + baixarBoletoAPI): título com
 * DATA_REGISTRO_BOLETO_API preenchida e BAIXADO_API <> 'S' tem o boleto em aberto no banco; ao excluir, o desktop pede
 * a baixa ao banco (permissão 102.34) e marca BAIXADO_API = 'S'. No SAX Web:
 *   - boleto do motor do SAX Web (cobranca_titulo registrado/enviado com o mesmo nosso número): também baixa no banco
 *     antes de excluir (baixarMotorNoBanco, registro.baixarAgora) e, se o banco recusar ou não responder, nada é
 *     excluído. Só na cobrança por arquivo de remessa, sem resposta na hora, a baixa vai depois, na próxima remessa
 *     (varredura, registro.js, passo 3);
 *   - boleto do SAX desktop num tipo com a cobrança pelo SAX Web ativa por API: baixa no banco agora, antes de excluir;
 *     se o banco recusar ou não responder, nada é excluído;
 *   - os demais (tipo sem cobrança pelo SAX Web, cobrança por arquivo de remessa, banco sem baixa pela API ou boleto
 *     sem a identificação do banco): impedem a exclusão — baixe o boleto pelo SAX desktop ou no banco antes.
 */

const REGISTRADO = "R.DATA_REGISTRO_BOLETO_API > '1900-01-01' AND IFNULL(R.BAIXADO_API, 'N') <> 'S'";

/** Títulos da lista com boleto registrado no banco e ainda não baixado, com o boleto do motor quando houver. */
async function registrados(codigos) {
	const lista = [...new Set((codigos || []).map(n).filter((x) => x > 0))];
	if (!lista.length) return [];
	const linhas = await b.consultar(`SELECT R.CODIGO AS codigo, TRIM(R.DOCUMENTO) AS documento, R.TIPO_RECEBIMENTO AS tipo,
			TRIM(IFNULL(R.NUM_BLOQUETO, '')) AS bloqueto, NULLIF(TRIM(IFNULL(R.BOLETO_API_ID, '')), '') AS boleto_api_id
		FROM ${T.receber()} R WHERE R.CODIGO IN (:l) AND ${REGISTRADO}`, { l: lista });
	if (!linhas.length) return [];
	let doMotor = new Set();
	try {
		doMotor = new Set((await b.consultar(`SELECT DISTINCT X.CONTA_RECEBER_ID AS c FROM ${T.titulo()} X JOIN ${T.receber()} R ON R.CODIGO = X.CONTA_RECEBER_ID
			WHERE X.CONTA_RECEBER_ID IN (:l) AND X.SITUACAO IN ${registro.NO_BANCO} AND X.NOSSO_NUMERO_TEXTO = TRIM(R.NUM_BLOQUETO)`,
		{ l: linhas.map((x) => x.codigo) })).map((x) => n(x.c)));
	} catch (e) {
		if (!semTabela(e)) throw e; // empresa sem o motor de cobrança: todo boleto registrado é do desktop
	}
	return linhas.map((x) => ({ ...x, codigo: n(x.codigo), tipo: n(x.tipo), motor: doMotor.has(n(x.codigo)) }));
}

/** Id do boleto no banco gravado pelo desktop (ex.: ct_receb.CRESOL_ID) ou o BOLETO_API_ID. */
async function idNoBanco(perfil, titulo) {
	if (perfil.colunaIdReceber) {
		const [l] = await b.consultar(`SELECT NULLIF(TRIM(IFNULL(${perfil.colunaIdReceber}, '')), '') AS id FROM ${T.receber()} WHERE CODIGO = :c`, { c: titulo.codigo }).catch(() => []);
		if (l && l.id) return String(l.id);
	}
	return titulo.boleto_api_id ? String(titulo.boleto_api_id) : '';
}

/**
 * Separa os boletos registrados dos títulos a excluir: os do motor (a varredura baixa), os do desktop que o SAX Web
 * baixa agora (com o convênio e o id no banco) e os que impedem a exclusão (com o motivo).
 */
async function analisar(codigos) {
	const lista = await registrados(codigos);
	const r = { registrados: lista, motor: [], baixar: [], impedem: [] };
	const convCache = new Map();
	for (const tit of lista) {
		if (tit.motor) { r.motor.push(tit); continue; }
		if (!convCache.has(tit.tipo)) convCache.set(tit.tipo, await convenios.ativoDoTipo(tit.tipo));
		const conv = convCache.get(tit.tipo);
		const impede = (motivo) => r.impedem.push({ codigo: tit.codigo, documento: tit.documento, motivo });
		if (!conv) { impede('tem boleto registrado no banco pelo SAX desktop num tipo de recebimento sem a cobrança pelo SAX Web (baixe o boleto pelo SAX desktop antes)'); continue; }
		if (conv.canal === 'CNAB240') { impede('tem boleto registrado no banco e a cobrança do tipo é por arquivo de remessa (baixe o boleto no banco antes)'); continue; }
		let perfil = null;
		try { perfil = require('./bancos').perfil(conv.banco); } catch (e) { perfil = null; }
		if (!perfil || !perfil.criarCliente) { impede('tem boleto registrado no banco e o banco do tipo não baixa boletos pela API do SAX Web (baixe o boleto pelo SAX desktop antes)'); continue; }
		const idBanco = await idNoBanco(perfil, tit);
		if (perfil.colunaIdReceber && !idBanco) { impede(`tem boleto registrado no ${perfil.nome} sem a identificação do banco gravada (baixe o boleto pelo SAX desktop ou no banco antes)`); continue; }
		r.baixar.push({ ...tit, idBanco, convenio: conv, perfil });
	}
	return r;
}

/**
 * Pede ao banco a baixa dos boletos do desktop (antes da exclusão) e marca BAIXADO_API = 'S', como o desktop.
 * Devolve { baixados: [codigo], falhas: [{ codigo, documento, motivo }] }.
 */
async function baixarNoBanco(lista) {
	const res = { baixados: [], falhas: [] };
	const clientes = new Map();
	for (const tit of lista) {
		try {
			const conv = tit.convenio;
			if (!clientes.has(conv.tipo)) clientes.set(conv.tipo, await convenios.cliente(await convenios.ler(conv.tipo)));
			const { perfil, api } = clientes.get(conv.tipo);
			const nossoNumero = perfil.lerNossoNumero ? perfil.lerNossoNumero(tit.bloqueto) : n(String(tit.bloqueto).replace(/\D/g, ''));
			await api.baixar(nossoNumero, { idBanco: tit.idBanco });
			await b.executar(`UPDATE ${T.receber()} SET BAIXADO_API = 'S' WHERE CODIGO = :c`, { c: tit.codigo });
			res.baixados.push(tit.codigo);
		} catch (e) {
			res.falhas.push({ codigo: tit.codigo, documento: tit.documento, motivo: texto(e && e.message) || 'o banco não respondeu' });
		}
	}
	return res;
}

/**
 * Pede ao banco, antes da exclusão, a baixa dos boletos do motor do SAX Web. Banco fora do ar: para no primeiro, sem
 * esperar o tempo limite de cada título. Devolve { baixados, falhas, remessa } (remessa: títulos da cobrança por arquivo).
 */
async function baixarMotorNoBanco(lista, usuario) {
	const res = { baixados: [], falhas: [], remessa: [] };
	for (const tit of lista) {
		try {
			const r = await registro.baixarAgora(tit.codigo, usuario);
			if (r.remessa) res.remessa.push(tit);
			else res.baixados.push(tit.codigo);
		} catch (e) {
			res.falhas.push({ codigo: tit.codigo, documento: tit.documento, motivo: texto(e && e.message) || 'o banco não respondeu' });
			if (e && e.transitorio) break;
		}
	}
	return res;
}

/** Depois da exclusão: a varredura dos convênios dos boletos do motor comanda a baixa no banco na hora. */
async function baixarDoMotor(lista) {
	const tipos = [...new Set((lista || []).map((x) => x.tipo))];
	for (const tipo of tipos) {
		const conv = await convenios.ativoDoTipo(tipo);
		if (conv) await registro.sincronizar(conv);
	}
	if (tipos.length) registro.agendarProcessamento();
}

module.exports = { registrados, analisar, baixarNoBanco, baixarMotorNoBanco, baixarDoMotor };
