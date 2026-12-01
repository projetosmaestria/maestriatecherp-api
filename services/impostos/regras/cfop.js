const { carregarProduto, int } = require('./produto');

/*
 * Regra de CFOP: escolhe, entre os CFOPs permitidos pela transação (CFOP01..CFOP08), o de maior prioridade em regras_cfop.
 * Conversão de RegraCFOP (sax/_Shared/uFuncoesRegrasImpostos.pas:1153). Devolve o CFOP completo ("6.401") ou '' se nenhuma regra casar.
 */

/**
 * @param {object} db
 * @param {object} p
 * @param {string} p.origem, p.destino        UF do emitente e do destinatário
 * @param {boolean} p.substTribut             tem ST (alíquota de ST > 0, ou CST 60 / 500)
 * @param {string} p.tipoEmprOrig, p.tipoEmprDest, p.contribDest
 * @param {'P'|'S'|string} p.prodServ         produto, serviço ou outro
 * @param {number} p.codProdServ, p.filial, p.transacao
 * @param {boolean} p.suframaDest
 * @param {string} [p.consumidorFinal='X']
 * @param {number} [p.indicadorPresenca=-1], p.modalidadeFrete [-1]
 */
async function resolverRegraCfop(db, p) {
	const pub = db.publico;
	const consumidorFinal = p.consumidorFinal || 'X';
	const indicadorPresenca = p.indicadorPresenca === undefined ? -1 : p.indicadorPresenca;
	const modalidadeFrete = p.modalidadeFrete === undefined ? -1 : p.modalidadeFrete;

	const [tr] = await db.consultar(
		`SELECT ENT_SAI, CFOP01, CFOP02, CFOP03, CFOP04, CFOP05, CFOP06, CFOP07, CFOP08 FROM ${db.principal}.transacoes WHERE FILIAL = :filial AND CODIGO = :transacao`,
		{ filial: int(p.filial), transacao: int(p.transacao) });
	// Delphi: transação inexistente dá erro ("RegraCFOP: ..."). Aqui o erro é explícito.
	if (!tr || !tr.ENT_SAI) throw new Error(`RegraCFOP: transação ${p.transacao} da filial ${p.filial} não encontrada`);
	const entSai = String(tr.ENT_SAI)[0];
	// Concat_WS(",", ...) ignora nulos; os "vazios" do desktop são 0
	const cfops = [tr.CFOP01, tr.CFOP02, tr.CFOP03, tr.CFOP04, tr.CFOP05, tr.CFOP06, tr.CFOP07, tr.CFOP08].filter((v) => v !== null && v !== undefined).map((v) => int(v));
	// DESVIO DO DELPHI: lista vazia gera "CODIGO In ()" (erro de SQL no MySQL). Aqui devolve '' (nenhuma regra).
	if (!cfops.length) return '';

	const ufDestino = (consumidorFinal === 'S' && indicadorPresenca === 1 && modalidadeFrete === 5) ? p.origem : p.destino;
	const temItem = p.prodServ === 'P' || p.prodServ === 'S';

	let grupo = 0; let subgrupo = 0; let marca = 0; let classFiscal = 0; let tipo = 0;
	if (p.prodServ === 'P') {
		({ grupo, subgrupo, marca, classFiscal, tipo } = await carregarProduto(db, p.codProdServ));
	} else if (p.prodServ === 'S') {
		const [sv] = await db.consultar(`SELECT GRUPO FROM ${pub}.cad_serv WHERE CODIGO = :cod`, { cod: int(p.codProdServ) });
		grupo = sv ? int(sv.GRUPO) : 0;
	}

	let filtroItem;
	if (!temItem) filtroItem = `AND APLIC_PROD = 'N' AND APLIC_SERV = 'N'`;
	else if (p.prodServ === 'P') {
		filtroItem = `AND ((APLIC_PROD = 'G')
		  OR (APLIC_PROD = 'C' AND (
		       (GRUPO IN (0, :GRUP)) AND (SUBGRUPO IN (0, :SUBG)) AND (MARCA IN (0, :MARC)) AND (CLASS_FISCAL IN (0, :CLAS))
		       AND (FORNECEDOR = 0 OR FORNECEDOR IN (SELECT FORNECEDOR FROM ${db.principal}.for_prod WHERE PRODUTO = :PRODSERV))
		       AND (SUBSTR(TIPO_PROD, :TIP, 1) = 'S')))
		  OR (APLIC_PROD = 'E' AND (
		       (SUBAPLIC_PROD = 'P' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_cfop WHERE PROD_SERV = 'P' AND COD_ITEM = :PRODSERV))
		    OR (SUBAPLIC_PROD = 'C' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_cfop WHERE PROD_SERV = 'P' AND COD_ITEM = :CLAS))
		    OR (SUBAPLIC_PROD = 'G' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_cfop WHERE PROD_SERV = 'P' AND COD_ITEM = :GRUP)))))`;
	} else {
		filtroItem = `AND ((APLIC_SERV = 'G')
		  OR (APLIC_SERV = 'E' AND (
		       (SUBAPLIC_SERV = 'S' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_cfop WHERE PROD_SERV = 'S' AND COD_ITEM = :PRODSERV))
		    OR (SUBAPLIC_SERV = 'G' AND CODIGO IN (SELECT REGRA FROM ${pub}.itens_regra_cfop WHERE PROD_SERV = 'S' AND COD_ITEM = :GRUP)))))`;
	}

	let dominio;
	if (p.origem === 'EX' || ufDestino === 'EX') dominio = 'N';
	else if (p.origem !== ufDestino) dominio = 'I';
	else dominio = 'E';

	const prm = {
		ENTSAI: entSai, ST: p.substTribut ? 'S' : 'N', DOMIN: dominio, SUDEST: p.suframaDest ? 'S' : 'N', ATEMIT: p.tipoEmprOrig, CONT: p.contribDest, ATDEST: p.tipoEmprDest,
		PRODSERV: int(p.codProdServ), GRUP: grupo, SUBG: subgrupo, MARC: marca, CLAS: classFiscal, TIP: tipo + 1,
	};
	const linhas = await db.consultar(
		`SELECT CFOP,
		   (CASE APLIC_PROD WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END) AS PRIOR_PROD,
		   (CASE SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 ELSE 3 END) AS SUBPRIOR_PROD,
		   (CASE APLIC_SERV WHEN 'E' THEN 1 WHEN 'G' THEN 2 ELSE 3 END) AS PRIOR_SERV,
		   (CASE SUBAPLIC_SERV WHEN 'S' THEN 1 ELSE 2 END) AS SUBPRIOR_SERV
		 FROM ${pub}.regras_cfop
		 WHERE ENT_SAI = :ENTSAI
		   AND CODIGO IN (${cfops.join(',')})
		   AND SUBST_TRIBUT IN ('*', :ST)
		   AND DOMINIO IN ('*', :DOMIN)
		   AND ATIV_EMIT IN ('*', :ATEMIT)
		   AND ATIV_DEST IN ('*', :ATDEST)
		   AND SUFR_DEST IN ('*', :SUDEST)
		   AND CONTRIB IN ('*', :CONT)
		   ${filtroItem}
		   AND ATIVO = 'S'
		 ORDER BY PRIOR_PROD, PRIOR_SERV, SUBPRIOR_PROD, SUBPRIOR_SERV,
		   ENT_SAI DESC, SUBST_TRIBUT DESC, DOMINIO DESC,
		   ATIV_EMIT DESC, CONTRIB DESC, ATIV_DEST DESC,
		   GRUPO DESC, SUBGRUPO DESC, MARCA DESC,
		   CLASS_FISCAL DESC, FORNECEDOR DESC, CFOP
		 LIMIT 1`, prm);

	if (!linhas.length) return '';
	const sufixo = `.${linhas[0].CFOP === null || linhas[0].CFOP === undefined ? '' : String(linhas[0].CFOP)}`;
	if (entSai === 'E') {
		if (p.origem === 'EX' || ufDestino === 'EX') return `3${sufixo}`;
		return p.origem !== ufDestino ? `2${sufixo}` : `1${sufixo}`;
	}
	if (p.origem === 'EX' || ufDestino === 'EX') return `7${sufixo}`;
	return p.origem !== ufDestino ? `6${sufixo}` : `5${sufixo}`;
}

module.exports = { resolverRegraCfop };
