const filiais = require('../../../utils/filiais_usuario');
const auditoria = require('../../../utils/auditoria');
const c = require('../conferencia/comum');
const regras = require('./regras');
const fiscal = require('./fiscal');
const nextop = require('./nextop');

/*
 * Estação do SAX PDV (principal.pdv_estacao, script_pdv.sql): uma linha por computador (header x-estacao) e empresa,
 * com o documento que emite (NFC-e ou não fiscal), as séries, a transação e o caixa. A série de NFC-e é única por
 * estação (a numeração da contingência offline é da estação, decisão 5).
 */

const DOCUMENTOS = { NFCE: 'NFC-e', NAO_FISCAL: 'Não fiscal' };
// Modelos de documento fiscal: a série não fiscal do PDV é qualquer outra (01 na tabacaria, 00 no demo)
const MODELOS_FISCAIS = ['55', '65', '99'];

const SQL = () => `SELECT E.ID, E.FILIAL, E.NOME, E.DESCRICAO, E.DOCUMENTO, E.SERIE_NFCE, E.SERIE_NAO_FISCAL, E.TRANSACAO, E.CAIXA,
		E.VENDA_OFFLINE, E.ATIVA, E.VERSAO_APP, E.ULTIMO_CONTATO, E.NEXTOP_CAIXA,
		TRIM(SN.NOME) AS SERIE_NFCE_NOME, TRIM(SF.NOME) AS SERIE_NAO_FISCAL_NOME, TRIM(SN.MODELO) AS SERIE_NFCE_MODELO, TRIM(SF.MODELO) AS SERIE_NAO_FISCAL_MODELO, TRIM(T.NOME) AS TRANSACAO_NOME, TRIM(CX.NOME) AS CAIXA_NOME
	FROM ${c.PRI()}.pdv_estacao E
	LEFT JOIN ${c.PRI()}.series SN ON SN.CODIGO = E.SERIE_NFCE
	LEFT JOIN ${c.PRI()}.series SF ON SF.CODIGO = E.SERIE_NAO_FISCAL
	LEFT JOIN ${c.PRI()}.transacoes T ON T.CODIGO = E.TRANSACAO AND T.FILIAL = E.FILIAL
	LEFT JOIN ${c.P()}_financeiro.ct_mvto CX ON CX.CODIGO = E.CAIXA`;

function montar(l) {
	if (!l) return null;
	return {
		id: Number(l.ID), filial: Number(l.FILIAL), nome: c.texto(l.NOME), descricao: c.texto(l.DESCRICAO),
		documento: c.texto(l.DOCUMENTO), documento_nome: DOCUMENTOS[c.texto(l.DOCUMENTO)] || c.texto(l.DOCUMENTO),
		serie_nfce: l.SERIE_NFCE ? { codigo: Number(l.SERIE_NFCE), nome: c.texto(l.SERIE_NFCE_NOME), modelo: c.texto(l.SERIE_NFCE_MODELO) } : null,
		serie_nao_fiscal: l.SERIE_NAO_FISCAL ? { codigo: Number(l.SERIE_NAO_FISCAL), nome: c.texto(l.SERIE_NAO_FISCAL_NOME), modelo: c.texto(l.SERIE_NAO_FISCAL_MODELO) } : null,
		transacao: l.TRANSACAO ? { codigo: Number(l.TRANSACAO), nome: c.texto(l.TRANSACAO_NOME) } : null,
		caixa: l.CAIXA ? { codigo: Number(l.CAIXA), nome: c.texto(l.CAIXA_NOME) } : null,
		venda_offline: c.sim(l.VENDA_OFFLINE), ativa: c.texto(l.ATIVA).toUpperCase() !== 'N',
		versao_app: c.texto(l.VERSAO_APP), ultimo_contato: c.dataSql(l.ULTIMO_CONTATO),
		// Nextop: número do caixa desta estação no monitoramento (sugerido na abertura do caixa); 0 = sem
		nextop_caixa: Number(l.NEXTOP_CAIXA) || 0,
	};
}

const semScript = () => new regras.ErroPdv(503, 'sem_script', 'Esta base ainda não tem as tabelas do MaestriaTech PDV. Peça ao suporte para aplicar o script do banco (script_pdv.sql).');

async function consultar(sql, r, t) {
	try {
		return await c.consultar(sql, r, t);
	} catch (e) {
		if (c.tabelaNaoExiste(e)) throw semScript();
		throw e;
	}
}

/** Estação desta máquina (x-estacao) na empresa; null quando ainda não foi configurada. */
async function daMaquina(req, filial, t = null) {
	const nome = c.estacao(req).estacao;
	if (!nome) throw new regras.ErroPdv(422, 'sem_estacao', 'O MaestriaTech PDV não mandou o nome do computador (x-estacao).');
	const [l] = await consultar(`${SQL()} WHERE E.FILIAL = :filial AND E.NOME = :nome ${t ? 'FOR UPDATE' : ''}`, { filial, nome }, t);
	return montar(l);
}

/** Registra o contato e a versão do aplicativo (não falha a operação). */
async function registrarContato(req, id, t = null) {
	const { versao } = c.estacao(req);
	await c.executar(`UPDATE ${c.PRI()}.pdv_estacao SET ULTIMO_CONTATO = NOW(), VERSAO_APP = :versao WHERE ID = :id`, { id, versao: versao || null }, t).catch(() => null);
}

/** GET /pdv/estacoes?empresa= — estações da empresa (020.11 ou supervisor). */
async function listar(req, filial) {
	const f = c.inteiro(filial);
	if (!(await filiais.liberada(req, f))) throw new regras.ErroPdv(403, 'empresa_nao_liberada', 'Empresa não liberada para você.');
	await c.exigirPermissao(req, '020.11', 'configurar as estações do MaestriaTech PDV');
	return (await consultar(`${SQL()} WHERE E.FILIAL = :f ORDER BY E.NOME`, { f })).map(montar);
}

/**
 * PUT /pdv/estacao — configura a estação desta máquina (020.11 ou supervisor). Corpo: { empresa, descricao,
 * documento (NFCE|NAO_FISCAL), serie_nfce, serie_nao_fiscal, transacao, caixa, venda_offline, ativa }.
 */
async function configurar(req, corpo = {}) {
	const filial = c.inteiro(corpo.empresa || corpo.filial);
	if (!(await filiais.liberada(req, filial))) throw new regras.ErroPdv(403, 'empresa_nao_liberada', 'Empresa não liberada para você.');
	await c.exigirPermissao(req, '020.11', 'configurar a estação do MaestriaTech PDV');
	const nome = c.estacao(req).estacao;
	if (!nome) throw new regras.ErroPdv(422, 'sem_estacao', 'O MaestriaTech PDV não mandou o nome do computador (x-estacao).');
	const documento = c.texto(corpo.documento).toUpperCase() || 'NAO_FISCAL';
	const serieNfce = c.inteiro(corpo.serie_nfce) || null;
	const serieNaoFiscal = c.inteiro(corpo.serie_nao_fiscal) || null;
	const transacao = c.inteiro(corpo.transacao) || null;
	const caixa = c.inteiro(corpo.caixa) || null;
	const nextopCaixa = nextop.numeroCaixa(corpo.nextop_caixa) || null;
	const erros = [];
	if (nextopCaixa !== null && !(nextopCaixa >= 1 && nextopCaixa <= 999)) erros.push('O caixa da Nextop vai de 1 a 999.');
	if (!DOCUMENTOS[documento]) erros.push('Documento inválido (use NFCE ou NAO_FISCAL).');
	if (documento === 'NFCE' && !serieNfce) erros.push('Escolha a série da NFC-e (modelo 65) da estação.');
	// NFC-e só pelo SysNF (decisão da etapa 4): sem ele, a estação vende só não fiscal
	if (documento === 'NFCE' && !(await fiscal.emiteNfce(filial))) erros.push(fiscal.MSG_SEM_SYSNF);
	if (documento === 'NAO_FISCAL' && !serieNaoFiscal) erros.push('Escolha a série não fiscal da estação.');
	const serie = async (codigo, modelo, rotulo) => {
		if (!codigo) return;
		const s = await c.primeira(`SELECT CODIGO, FILIAL, TRIM(NOME) NOME, TRIM(MODELO) MODELO FROM ${c.PRI()}.series WHERE CODIGO = :codigo`, { codigo });
		if (!s) erros.push(`A série ${codigo} não existe.`);
		else if (Number(s.FILIAL) !== filial) erros.push(`A série ${s.NOME} é de outra empresa.`);
		else if (modelo === '65' ? c.texto(s.MODELO) !== '65' : MODELOS_FISCAIS.includes(c.texto(s.MODELO))) erros.push(`A série ${s.NOME} não é ${rotulo}.`);
	};
	await serie(serieNfce, '65', 'de NFC-e (modelo 65)');
	await serie(serieNaoFiscal, '01', 'não fiscal (NF-e, NFC-e e NFS-e não servem aqui)');
	if (serieNfce) {
		const outra = await c.primeira(`SELECT NOME FROM ${c.PRI()}.pdv_estacao WHERE SERIE_NFCE = :s AND NOT (FILIAL = :f AND NOME = :nome)`, { s: serieNfce, f: filial, nome }).catch((e) => { if (c.tabelaNaoExiste(e)) throw semScript(); throw e; });
		if (outra) erros.push(`A série de NFC-e já é da estação ${c.texto(outra.NOME)}: cada estação tem a sua (numeração da contingência).`);
	}
	if (transacao) {
		const tr = await c.primeira(`SELECT CODIGO, TRIM(NOME) NOME, ENT_SAI, ATIVA FROM ${c.PRI()}.transacoes WHERE CODIGO = :transacao AND FILIAL = :filial`, { transacao, filial });
		if (!tr) erros.push(`A transação ${transacao} não existe nesta empresa.`);
		else if (c.texto(tr.ENT_SAI).toUpperCase() !== 'S') erros.push(`A transação ${tr.NOME} não é de saída.`);
		else if (c.texto(tr.ATIVA).toUpperCase() === 'N') erros.push(`A transação ${tr.NOME} está inativa.`);
	}
	if (caixa) {
		const cx = await c.primeira(`SELECT CODIGO, TRIM(NOME) NOME, TIPO_CONTA, FILIAL FROM ${c.P()}_financeiro.ct_mvto WHERE CODIGO = :caixa`, { caixa });
		if (!cx || c.texto(cx.TIPO_CONTA).toUpperCase() !== 'C') erros.push(`A conta ${caixa} não é um caixa.`);
		else if (Number(cx.FILIAL) && Number(cx.FILIAL) !== filial) erros.push(`O caixa ${cx.NOME} é de outra empresa.`);
	}
	if (erros.length) throw new regras.ErroPdv(422, 'campos_invalidos', erros.join(' '), { erros });

	const antes = await daMaquina(req, filial);
	const valores = {
		filial, nome, descricao: c.cortar(corpo.descricao, 60), documento, serieNfce, serieNaoFiscal, transacao, caixa,
		offline: c.marcado(corpo.venda_offline) ? 'S' : 'N', ativa: corpo.ativa === undefined || c.marcado(corpo.ativa) ? 'S' : 'N',
		usuario: Number(req.userId) || 0, nextopCaixa,
	};
	if (antes) {
		await c.executar(`UPDATE ${c.PRI()}.pdv_estacao SET DESCRICAO = :descricao, DOCUMENTO = :documento, SERIE_NFCE = :serieNfce,
			SERIE_NAO_FISCAL = :serieNaoFiscal, TRANSACAO = :transacao, CAIXA = :caixa, VENDA_OFFLINE = :offline, ATIVA = :ativa,
			NEXTOP_CAIXA = :nextopCaixa, ALTERADO_POR = :usuario WHERE ID = :id`, { ...valores, id: antes.id });
	} else {
		await c.executar(`INSERT INTO ${c.PRI()}.pdv_estacao (FILIAL, NOME, DESCRICAO, DOCUMENTO, SERIE_NFCE, SERIE_NAO_FISCAL, TRANSACAO, CAIXA,
			VENDA_OFFLINE, ATIVA, NEXTOP_CAIXA, CADASTRO, ALTERADO_POR) VALUES (:filial, :nome, :descricao, :documento, :serieNfce, :serieNaoFiscal, :transacao,
			:caixa, :offline, :ativa, :nextopCaixa, NOW(), :usuario)`, valores);
	}
	const depois = await daMaquina(req, filial);
	const resumo = (e) => e && ({
		documento: e.documento_nome, serie_nfce: e.serie_nfce ? e.serie_nfce.nome : '', serie_nao_fiscal: e.serie_nao_fiscal ? e.serie_nao_fiscal.nome : '',
		transacao: e.transacao ? `${e.transacao.codigo} - ${e.transacao.nome}` : '', caixa: e.caixa ? `${e.caixa.codigo} - ${e.caixa.nome}` : '',
		venda_offline: e.venda_offline ? 'Sim' : 'Não', ativa: e.ativa ? 'Sim' : 'Não', descricao: e.descricao, nextop_caixa: e.nextop_caixa ? String(e.nextop_caixa) : '',
	});
	await auditoria.registrar(req, {
		tabela: 'pdv_estacao', entidade: 'Estação do MaestriaTech PDV', registroId: depois.id, acao: antes ? 'A' : 'I', antes: resumo(antes), depois: resumo(depois),
		rotulos: { documento: 'Documento', serie_nfce: 'Série da NFC-e', serie_nao_fiscal: 'Série não fiscal', transacao: 'Transação', caixa: 'Caixa', venda_offline: 'Venda offline', ativa: 'Ativa', descricao: 'Descrição', nextop_caixa: 'Caixa da Nextop' },
		descricao: `estação ${nome} do MaestriaTech PDV ${antes ? 'alterada' : 'incluída'}`,
	}).catch((e) => console.error('Log da estação do PDV', e && e.message));
	return depois;
}

/**
 * GET /pdv/estacao/opcoes?empresa= — o que pode ser escolhido na configuração da estação (020.11 ou supervisor): as
 * séries da empresa (NFC-e = modelo 65; não fiscal = as que não são NF-e, NFC-e nem NFS-e), as transações de saída
 * ativas (as do terminal de caixa primeiro) e os caixas (contas do tipo caixa da empresa ou sem empresa). A NFC-e
 * vem com `disponivel: false` e o motivo quando a empresa não emite NFC-e pelo SysNF.
 */
async function opcoes(req, filialQuery) {
	const filial = c.inteiro(filialQuery);
	if (!(await filiais.liberada(req, filial))) throw new regras.ErroPdv(403, 'empresa_nao_liberada', 'Empresa não liberada para você.');
	await c.exigirPermissao(req, '020.11', 'configurar a estação do MaestriaTech PDV');
	const series = await c.consultar(`SELECT CODIGO, TRIM(NOME) NOME, TRIM(MODELO) MODELO FROM ${c.PRI()}.series WHERE FILIAL = :filial ORDER BY NOME`, { filial });
	const transacoes = await c.consultar(`SELECT CODIGO, TRIM(NOME) NOME, TERM_CAIXA FROM ${c.PRI()}.transacoes
		WHERE FILIAL = :filial AND ENT_SAI = 'S' AND IFNULL(ATIVA, 'S') <> 'N' ORDER BY IF(TERM_CAIXA = 'S', 0, 1), NOME`, { filial });
	const caixas = await c.consultar(`SELECT CODIGO, TRIM(NOME) NOME FROM ${c.P()}_financeiro.ct_mvto
		WHERE TIPO_CONTA = 'C' AND IFNULL(FILIAL, 0) IN (0, :filial) ORDER BY NOME`, { filial });
	const serie = (s) => ({ codigo: Number(s.CODIGO), nome: c.texto(s.NOME), modelo: c.texto(s.MODELO) });
	const nfce = await fiscal.emiteNfce(filial);
	return {
		documentos: Object.entries(DOCUMENTOS).map(([codigo, nome]) => ({
			codigo, nome, disponivel: codigo !== 'NFCE' || nfce, motivo: codigo === 'NFCE' && !nfce ? fiscal.MSG_SEM_SYSNF : null,
		})),
		series_nfce: series.filter((s) => c.texto(s.MODELO) === '65').map(serie),
		series_nao_fiscais: series.filter((s) => !MODELOS_FISCAIS.includes(c.texto(s.MODELO))).map(serie),
		transacoes: transacoes.map((t) => ({ codigo: Number(t.CODIGO), nome: c.texto(t.NOME), terminal_caixa: c.sim(t.TERM_CAIXA) })),
		caixas: caixas.map((x) => ({ codigo: Number(x.CODIGO), nome: c.texto(x.NOME) })),
		// Nextop ativa na empresa: a configuração mostra o "Caixa da Nextop" da estação
		nextop: await nextop.ativa(filial),
	};
}

module.exports = { DOCUMENTOS, MODELOS_FISCAIS, montar, daMaquina, registrarContato, listar, opcoes, configurar };
