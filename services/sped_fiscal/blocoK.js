const b = require('../fiscal/dfe/banco');
const bancoEmpresa = require('../../utils/banco_empresa');
const { n, r3, IND_EST } = require('../contabil/estoque_sped/regras');
const { DO_BLOCO_K, NOMES } = require('./tipo_item');

/*
 * SPED Fiscal, bloco K: controle da produção e do estoque (docs/sped_fiscal/bloco_k.md).
 *   K010  leiaute do bloco (parâmetro sped_bloco_k da empresa); por enquanto só o 2, dos saldos de estoque;
 *   K100  período; K200 saldo de cada produto no fim do mês; K280 correção de mês já transmitido, só a escolhida na tela.
 * Lê só o mês apurado e fechado em SPED > Estoque do bloco K. Saldo negativo não vai no arquivo e vira aviso.
 */

const PRI = bancoEmpresa.banco('principal');
const NAO_GERA = 'NAO_GERA';
const LEIAUTES = { SALDOS: '2' };
const TELA = 'Contábil e Escrita > SPED > Estoque do bloco K';
const mesAno = (iso) => `${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

async function apuracaoDoMes(filial, dtIni) {
	const [a] = await b.consultar(`SELECT ID id, SITUACAO situacao, ORIGEM origem, DATE_FORMAT(DATA_FECHAMENTO, '%Y-%m-%d %H:%i:%s') fechada_em FROM ${PRI}.sped_estoque_apuracao WHERE FILIAL = :filial AND ANO = :ano AND MES = :mes`,
		{ filial: n(filial), ano: n(dtIni.slice(0, 4)), mes: n(dtIni.slice(5, 7)) });
	return a || null;
}

/** { apuracao, saldos, correcoes } do mês; apuracao null se ele não foi apurado. */
async function ler(filial, dtIni) {
	const apuracao = await apuracaoDoMes(filial, dtIni);
	if (!apuracao || apuracao.situacao !== 'FECHADA') return { apuracao, saldos: [], correcoes: [] };
	const saldos = await b.consultar(`SELECT PRODUTO produto, TIPO_ESTOQUE tipo_estoque, PARTICIPANTE participante, QUANTIDADE quantidade FROM ${PRI}.sped_estoque_saldo WHERE ID_APURACAO = :id ORDER BY PRODUTO, TIPO_ESTOQUE, PARTICIPANTE`, { id: apuracao.id });
	const correcoes = await b.consultar(`SELECT DATE_FORMAT(DATA_ESTOQUE, '%Y-%m-%d') data, PRODUTO produto, TIPO_ESTOQUE tipo_estoque, PARTICIPANTE participante, QUANTIDADE_INFORMADA informada, QUANTIDADE_ATUAL atual
		FROM ${PRI}.sped_estoque_correcao WHERE ID_APURACAO = :id AND INCLUIR = 'S' ORDER BY DATA_ESTOQUE, PRODUTO, TIPO_ESTOQUE, PARTICIPANTE`, { id: apuracao.id });
	return { apuracao, saldos, correcoes };
}

/**
 * Bloco K (sem K001/K990). ctx = { filial, dtIni, dtFin, empresa, opcoes, parametros, estoque (testes: o de ler()) }.
 * Devolve { registros, avisos, bloqueios, resumo (ou null) }.
 */
async function montar(ctx, ref) {
	const { filial, dtIni, dtFin, empresa = {}, opcoes = {}, parametros = {} } = ctx;
	const saida = { registros: [], avisos: [], bloqueios: [], resumo: null };
	const leiaute = parametros.blocoK || NAO_GERA;
	if (opcoes.gerarBlocoK === false || leiaute === NAO_GERA) return saida;
	const bloquear = (mensagem) => { saida.bloqueios.push({ reg: 'K100', chave: '', mensagem }); return saida; };
	if (['S', 'SE'].includes(String(empresa.REGIME_TRIBUT || '').trim().toUpperCase())) {
		saida.avisos.push({ reg: 'K100', chave: '', mensagem: 'a empresa é do Simples Nacional e está dispensada do bloco K: ele saiu sem movimento' });
		return saida;
	}
	if (!LEIAUTES[leiaute]) return bloquear('O SAX Web ainda não gera o bloco K com a produção. Escolha "Só os saldos de estoque" em Empresas > Parâmetros da empresa > Regras das telas > SPED Fiscal.');
	const { apuracao, saldos, correcoes } = ctx.estoque || await ler(filial, dtIni);
	if (!apuracao) return bloquear(`O estoque de ${mesAno(dtIni)} não foi apurado: apure e feche o mês em ${TELA}.`);
	if (apuracao.situacao !== 'FECHADA') return bloquear(`O estoque de ${mesAno(dtIni)} está aberto: confira e feche o mês em ${TELA}.`);

	const comuns = (l, origem) => {
		const participante = l.tipo_estoque === 'PROPRIO' ? '' : l.participante;
		ref.item(`P${l.produto}`);
		if (participante) ref.participante(participante, origem);
		return { COD_ITEM: `P${l.produto}`, IND_EST: IND_EST[l.tipo_estoque], COD_PART: participante };
	};
	const positivos = saldos.filter((l) => n(l.quantidade) > 0);
	const k200 = positivos.map((l) => ({ REG: 'K200', DT_EST: dtFin, ...comuns(l, `K200 produto ${l.produto}`), QTD: r3(l.quantidade) }));
	const k280 = correcoes.map((l) => {
		const diferenca = r3(n(l.atual) - n(l.informada));
		return { REG: 'K280', DT_EST: l.data, ...comuns(l, `K280 produto ${l.produto}`), QTD_COR_POS: diferenca > 0 ? diferenca : '', QTD_COR_NEG: diferenca < 0 ? -diferenca : '' };
	});
	saida.registros = [{ REG: 'K010', IND_TP_LEIAUTE: LEIAUTES[leiaute] }, { REG: 'K100', DT_INI: dtIni, DT_FIN: dtFin }, ...k200, ...k280];
	const negativos = saldos.length - positivos.length;
	if (negativos) saida.avisos.push({ reg: 'K200', chave: '', mensagem: `${negativos} saldo(s) negativo(s) ficaram de fora do bloco K: confira em ${TELA}` });
	if (!positivos.length) saida.avisos.push({ reg: 'K200', chave: '', mensagem: 'nenhum produto com saldo no fim do mês: o bloco K saiu só com o período' });
	saida.resumo = { apuracao: n(apuracao.id), fechadaEm: apuracao.fechada_em, leiaute, saldos: k200.length, negativos, terceiros: k200.filter((r) => r.IND_EST !== '0').length, correcoes: k280.length };
	return saida;
}

/** Depois do bloco 0: o tipo do item pode ter mudado no cadastro depois da apuração. Devolve os bloqueios. */
function conferirTipos(registros, b0) {
	const tipos = new Map(b0.registros.filter((r) => r.REG === '0200').map((r) => [r.COD_ITEM, r.TIPO_ITEM]));
	const itens = new Set(registros.filter((r) => r.COD_ITEM && r.REG[0] === 'K').map((r) => r.COD_ITEM));
	return [...itens].filter((c) => tipos.has(c) && !DO_BLOCO_K.includes(tipos.get(c)))
		.map((c) => ({ reg: 'K200', chave: `produto ${c.slice(1)}: ${NOMES[tipos.get(c)] || tipos.get(c)}`, mensagem: `Produto com estoque no bloco K mudou para um tipo que o bloco não aceita: reabra o mês em ${TELA} e apure de novo.` }));
}

/** O estoque que foi no arquivo ainda é o fechado? k = resumo.blocoK da geração. */
async function mudouDepois(k, transaction) {
	const [a] = await b.consultar(`SELECT SITUACAO situacao, DATE_FORMAT(DATA_FECHAMENTO, '%Y-%m-%d %H:%i:%s') fechada_em FROM ${PRI}.sped_estoque_apuracao WHERE ID = :id LOCK IN SHARE MODE`, { id: n(k.apuracao) }, transaction);
	return !a || a.situacao !== 'FECHADA' || a.fechada_em !== k.fechadaEm;
}

module.exports = { montar, ler, conferirTipos, mudouDepois, LEIAUTES };
