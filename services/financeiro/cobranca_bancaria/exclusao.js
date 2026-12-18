const { b, T, ehArquivo, texto, n, digitos, semTabela } = require('./comum');
const convenios = require('./convenio');
const registro = require('./registro');

/*
 * Boleto registrado no banco quando o título a receber é excluído (chamado 52462), baixado por outra forma, como Pix
 * (chamado 52496; a baixa usa por services/financeiro/baixa/boleto_registrado.js), ou quando o tipo de recebimento do
 * título é trocado no cadastro (chamado 52384; controllers/financeiro/contas_receber.js, update).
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
 * Tipo de recebimento trocado depois do registro (ex.: boleto Cresol que virou Pix): o banco sai do próprio boleto (linha
 * digitável ou coluna do id do banco) e a cobrança é procurada entre as ativas desse banco; antes de baixar, o boleto é
 * consultado e conferido, para nunca baixar o de outra conta com o mesmo nosso número.
 */

const REGISTRADO = "R.DATA_REGISTRO_BOLETO_API > '1900-01-01' AND IFNULL(R.BAIXADO_API, 'N') <> 'S'";

/** Títulos da lista com boleto registrado no banco e ainda não baixado, com o boleto do motor quando houver. */
async function registrados(codigos) {
	const lista = [...new Set((codigos || []).map(n).filter((x) => x > 0))];
	if (!lista.length) return [];
	const linhas = await b.consultar(`SELECT R.CODIGO AS codigo, TRIM(R.DOCUMENTO) AS documento, R.TIPO_RECEBIMENTO AS tipo,
			TRIM(IFNULL(R.NUM_BLOQUETO, '')) AS bloqueto, NULLIF(TRIM(IFNULL(R.BOLETO_API_ID, '')), '') AS boleto_api_id,
			IFNULL(R.LINHA_DIGITAVEL, '') AS linha_digitavel
		FROM ${T.receber()} R WHERE R.CODIGO IN (:l) AND ${REGISTRADO}`, { l: lista });
	if (!linhas.length) return [];
	// Boleto do motor: guarda o tipo do convênio que o registrou (o do título pode ter mudado)
	let doMotor = new Map();
	try {
		doMotor = new Map((await b.consultar(`SELECT X.CONTA_RECEBER_ID AS c, C.TIPO_RECEBIMENTO_ID AS tipo FROM ${T.titulo()} X JOIN ${T.receber()} R ON R.CODIGO = X.CONTA_RECEBER_ID
			JOIN ${T.convenio()} C ON C.ID = X.CONVENIO_ID
			WHERE X.CONTA_RECEBER_ID IN (:l) AND X.SITUACAO IN ${registro.NO_BANCO} AND X.NOSSO_NUMERO_TEXTO = TRIM(R.NUM_BLOQUETO)`,
		{ l: linhas.map((x) => x.codigo) })).map((x) => [n(x.c), n(x.tipo)]));
	} catch (e) {
		if (!semTabela(e)) throw e; // empresa sem o motor de cobrança: todo boleto registrado é do desktop
	}
	return linhas.map((x) => ({ ...x, codigo: n(x.codigo), tipo: n(x.tipo), motor: doMotor.has(n(x.codigo)), tipo_motor: doMotor.get(n(x.codigo)) || 0 }));
}

/** Código do banco pela linha digitável do boleto (47 dígitos), ou ''. */
const bancoDaLinha = (linha) => { const d = digitos(linha); return d.length === 47 ? d.slice(0, 3) : ''; };
/** Campos 1 a 3 da linha digitável (banco e campo livre: conta e nosso número); vencimento e valor, que mudam, ficam fora. */
const campoLivre = (linha) => { const d = digitos(linha); return d.length === 47 ? d.slice(0, 32) : ''; };
const perfilDo = (conv) => { try { return require('./bancos').perfil(conv.banco); } catch (e) { return null; } };

/** Id do boleto no banco gravado pelo desktop (ex.: ct_receb.CRESOL_ID) ou o BOLETO_API_ID. */
async function idNoBanco(perfil, titulo) {
	if (perfil.colunaIdReceber) {
		const [l] = await b.consultar(`SELECT NULLIF(TRIM(IFNULL(${perfil.colunaIdReceber}, '')), '') AS id FROM ${T.receber()} WHERE CODIGO = :c`, { c: titulo.codigo }).catch(() => []);
		if (l && l.id) return String(l.id);
	}
	return titulo.boleto_api_id ? String(titulo.boleto_api_id) : '';
}

/**
 * Cobranças ativas (por API) do banco em que o boleto foi registrado, quando o tipo atual do título não é o do registro.
 * O banco vem da linha digitável; sem ela, da coluna em que o desktop guarda o id do boleto (ex.: CRESOL_ID).
 */
async function doBancoDoBoleto(tit, banco, ativos) {
	const lista = [];
	for (const conv of ativos) {
		if (!conv.configurado || ehArquivo(conv.canal)) continue;
		const perfil = perfilDo(conv);
		if (!perfil || !perfil.criarCliente) continue;
		if (banco ? conv.banco !== banco : !perfil.colunaIdReceber) continue;
		const idBanco = await idNoBanco(perfil, banco ? tit : { codigo: tit.codigo });
		if (perfil.colunaIdReceber && !idBanco) continue;
		lista.push({ convenio: conv, perfil, idBanco });
	}
	return lista;
}

/**
 * Separa os boletos registrados dos títulos a excluir ou baixar: os do motor (a varredura baixa), os do desktop que o SAX
 * Web baixa agora (com as cobranças candidatas e o id no banco) e os que o SAX Web não consegue baixar (com o motivo).
 */
async function analisar(codigos) {
	const lista = await registrados(codigos);
	const r = { registrados: lista, motor: [], baixar: [], impedem: [] };
	const convCache = new Map();
	let ativos = null;
	for (const tit of lista) {
		if (tit.motor) { r.motor.push(tit); continue; }
		if (!convCache.has(tit.tipo)) convCache.set(tit.tipo, await convenios.ativoDoTipo(tit.tipo));
		const conv = convCache.get(tit.tipo);
		// razao: o motivo sem a orientação, que na exclusão é "antes de excluir"
		const impede = (razao, orientacao) => r.impedem.push({ codigo: tit.codigo, documento: tit.documento, razao, motivo: `${razao} (${orientacao})` });
		const banco = bancoDaLinha(tit.linha_digitavel);
		if (!conv || (banco && conv.banco !== banco)) {
			if (!ativos) ativos = await convenios.ativos();
			const candidatos = await doBancoDoBoleto(tit, banco, ativos);
			if (candidatos.length) r.baixar.push({ ...tit, candidatos, conferir: true });
			else impede('tem boleto registrado no banco pelo MaestriaTech desktop num tipo de recebimento sem a cobrança pelo MaestriaTech', 'baixe o boleto pelo MaestriaTech desktop antes');
			continue;
		}
		if (ehArquivo(conv.canal)) { impede('tem boleto registrado no banco e a cobrança do tipo é por arquivo de remessa', 'baixe o boleto no banco antes'); continue; }
		const perfil = perfilDo(conv);
		if (!perfil || !perfil.criarCliente) { impede('tem boleto registrado no banco e o banco do tipo não baixa boletos pela API do MaestriaTech', 'baixe o boleto pelo MaestriaTech desktop antes'); continue; }
		const idBanco = await idNoBanco(perfil, tit);
		if (perfil.colunaIdReceber && !idBanco) { impede(`tem boleto registrado no ${perfil.nome} sem a identificação do banco gravada`, 'baixe o boleto pelo MaestriaTech desktop ou no banco antes'); continue; }
		r.baixar.push({ ...tit, candidatos: [{ convenio: conv, perfil, idBanco }], conferir: false });
	}
	return r;
}

// O banco recusa a baixa de um boleto que já baixou (a pedido, por prazo ou protesto): para nós está feito, como no desktop
const JA_BAIXADO = /BAIXADO_(MANUALMENTE|DECURSO|PROTESTADO)/i;

/** O boleto consultado no banco é o do título? Pela linha digitável ou, sem ela, pelo nosso número. */
function mesmoBoleto(tit, nossoNumero, achado) {
	if (!achado) return false;
	const nosso = campoLivre(tit.linha_digitavel);
	const doBanco = campoLivre(achado.linhaDigitavel);
	if (nosso && doBanco) return nosso === doBanco;
	return nossoNumero > 0 && n(achado.nossoNumero) === nossoNumero;
}

/** Baixa um boleto no banco pela cobrança do tipo ou, com o tipo trocado, pela que reconhece o boleto. */
async function baixarUm(tit, clienteDe) {
	let erro = null;
	for (const c of tit.candidatos) {
		try {
			const { perfil, api } = await clienteDe(c.convenio);
			const nossoNumero = (perfil.lerNossoNumero ? perfil.lerNossoNumero(tit.bloqueto) : n(digitos(tit.bloqueto))) || 0;
			if (tit.conferir) {
				const achado = await api.consultar(nossoNumero, { idBanco: c.idBanco });
				if (!mesmoBoleto(tit, nossoNumero, achado)) continue;
				if (JA_BAIXADO.test(texto(achado.situacao))) return;
			}
			await api.baixar(nossoNumero, { idBanco: c.idBanco });
			return;
		} catch (e) {
			if (JA_BAIXADO.test(texto(e && e.message))) return;
			erro = e;
		}
	}
	throw erro || new Error('o boleto não foi encontrado nas cobranças ativas do banco em que foi registrado');
}

/**
 * Pede ao banco a baixa dos boletos do desktop (antes da exclusão ou da baixa do título) e marca BAIXADO_API = 'S', como
 * o desktop. Devolve { baixados: [codigo], falhas: [{ codigo, documento, motivo }] }.
 */
async function baixarNoBanco(lista) {
	const res = { baixados: [], falhas: [] };
	const clientes = new Map();
	const clienteDe = async (conv) => {
		if (!clientes.has(conv.tipo)) clientes.set(conv.tipo, await convenios.cliente(await convenios.ler(conv.tipo)));
		return clientes.get(conv.tipo);
	};
	for (const tit of lista) {
		try {
			await baixarUm(tit, clienteDe);
			await b.executar(`UPDATE ${T.receber()} SET BAIXADO_API = 'S' WHERE CODIGO = :c`, { c: tit.codigo });
			res.baixados.push(tit.codigo);
		} catch (e) {
			res.falhas.push({ codigo: tit.codigo, documento: tit.documento, motivo: texto(e && e.message) || 'o banco não respondeu' });
		}
	}
	return res;
}

/**
 * Pede ao banco, antes da exclusão (ou da troca do tipo de recebimento: `acao`), a baixa dos boletos do motor do SAX Web.
 * Banco fora do ar: para no primeiro, sem esperar o tempo limite de cada título. Devolve { baixados, falhas, remessa }
 * (remessa: títulos da cobrança por arquivo).
 */
async function baixarMotorNoBanco(lista, usuario, { acao } = {}) {
	const res = { baixados: [], falhas: [], remessa: [] };
	for (const tit of lista) {
		try {
			const r = acao ? await registro.baixarAgora(tit.codigo, usuario, { acao }) : await registro.baixarAgora(tit.codigo, usuario);
			if (r.remessa) res.remessa.push(tit);
			else res.baixados.push(tit.codigo);
		} catch (e) {
			res.falhas.push({ codigo: tit.codigo, documento: tit.documento, motivo: texto(e && e.message) || 'o banco não respondeu' });
			if (e && e.transitorio) break;
		}
	}
	return res;
}

/** Depois da exclusão ou da baixa do título: a varredura dos convênios dos boletos do motor comanda a baixa no banco na hora. */
async function baixarDoMotor(lista) {
	const tipos = [...new Set((lista || []).map((x) => x.tipo_motor || x.tipo))];
	for (const tipo of tipos) {
		const conv = await convenios.ativoDoTipo(tipo);
		if (conv) await registro.sincronizar(conv);
	}
	if (tipos.length) registro.agendarProcessamento();
}

module.exports = { registrados, analisar, baixarNoBanco, baixarMotorNoBanco, baixarDoMotor };
