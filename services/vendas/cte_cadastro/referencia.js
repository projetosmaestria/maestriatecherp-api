const b = require('../../financeiro/baixa/banco');
const { chaveValida } = require('../mdfe_cadastro/regras');
const t = require('./tabelas');
const r = require('./regras');

/*
 * CT-e de origem do complemento e do substituto: o que impede usá-lo, os avisos e o que o substituto tem de repetir.
 * Regras do MOC do CT-e 4.00 (Anexo I) e da NT 2025.001; o número entre parênteses é o da rejeição da SEFAZ.
 *   complemento   autorizado (655), não substituído (657), emitido há até 12 meses (933) e do mesmo serviço (835)
 *   substituto    autorizado (569), não substituído (570) nem complementado (659); mesmas partes (511, 512, 550, 551), UFs
 *                 (559, 560), serviço (834) e NF-e (734); tomador novo só entre as partes do original e da mesma UF (740, 741)
 * O prazo de 60 dias (563, que a SEFAZ da UF pode mudar) e o evento de desacordo do tomador (739), que o SAX não enxerga,
 * são avisos. O desktop exige também um CT-e de anulação, que não existe mais no 4.00.
 */

const PRI = () => b.PRI();
const n = (v) => Number(v) || 0;
const tx = (v) => String(v ?? '').trim();
const dataBr = (v) => String(v || '').slice(0, 10).split('-').reverse().join('/');
const rs = (v) => n(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dias = (de, ate) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);
const raiz = (documento) => { const d = r.digitos(documento); return d.length === 14 ? d.slice(0, 8) : d; };

/** Meses entre o ano e mês da chave (posições 3 a 6) e a data. */
function mesesDaChave(chave, hoje) {
	const c = r.digitos(chave);
	return (Number(hoje.slice(0, 4)) - (2000 + Number(c.slice(2, 4)))) * 12 + Number(hoje.slice(5, 7)) - Number(c.slice(4, 6));
}

/** Por que o CT-e não serve de origem. cte: consulta.paraEdicao; usos: [{ tipo: '1'|'3', numero }]. Pura. */
function impedimentos(tipo, cte, usos, hoje) {
	const p = [];
	const rotulo = `O CT-e ${cte.numero}`;
	const verbo = tipo === '1' ? 'complementado' : 'substituído';
	if (cte.situacao !== 'A' || cte.cancelada) p.push(`${rotulo} não está autorizado: só o CT-e autorizado e não cancelado pode ser ${verbo}.`);
	else if (!chaveValida(cte.chave)) p.push(`${rotulo} não tem chave de acesso válida.`);
	if (!['0', '3'].includes(cte.tipo)) p.push(`${rotulo} é de ${(t.TIPOS_CTE[cte.tipo] || 'anulação').toLowerCase()}: escolha o CT-e normal ou o substituto.`);
	if (!t.TIPOS_SERVICO[cte.servico] || cte.modal !== '1') p.push(`${rotulo} não é rodoviário ou tem um tipo de serviço que o MaestriaTech não emite.`);
	const substituto = usos.find((x) => x.tipo === '3');
	if (substituto) p.push(`${rotulo} já foi substituído pelo CT-e ${substituto.numero}.`);
	if (tipo === '3') {
		const complemento = usos.find((x) => x.tipo === '1');
		if (complemento) p.push(`${rotulo} tem o complemento ${complemento.numero}: a SEFAZ não aceita substituir CT-e já complementado.`);
	} else if (chaveValida(cte.chave) && mesesDaChave(cte.chave, hoje) > t.LIMITES.meses_complemento) p.push(`${rotulo} foi emitido há mais de ${t.LIMITES.meses_complemento} meses: a SEFAZ não aceita mais o complemento.`);
	return p;
}

/** O que o usuário precisa saber antes de gravar. abertos: títulos do CT-e de origem ainda não recebidos. Pura. */
function avisos(tipo, cte, abertos, hoje) {
	if (tipo !== '3') return [];
	const a = [`A SEFAZ só autoriza o substituto depois que o tomador registra o evento "prestação de serviço em desacordo" no CT-e ${cte.numero} (não se aplica a tomador do exterior).`];
	if (cte.data_emissao && dias(cte.data_emissao, hoje) > t.LIMITES.dias_substituicao) a.push(`O CT-e ${cte.numero} foi emitido há mais de ${t.LIMITES.dias_substituicao} dias, o prazo da SEFAZ para substituir: confirme com o fiscal se a sua UF aceita.`);
	if (abertos.length) a.push(`O CT-e ${cte.numero} tem ${abertos.length === 1 ? 'recebimento em aberto' : `${abertos.length} recebimentos em aberto`} (${abertos.map((x) => x.codigo).join(', ')}). Depois que a SEFAZ autorizar o substituto, o MaestriaTech oferece o cancelamento, para não cobrar o frete duas vezes.`);
	return a;
}

/** Texto padrão da observação, que o usuário completa com o motivo. */
function observacaoPadrao(cte) {
	return `Este documento substitui o CT-e ${String(cte.numero).padStart(6, '0')}, série ${cte.serie_numero || '1'}, chave de acesso: ${cte.chave}, emitido em ${dataBr(cte.data_emissao)} no valor de R$ ${rs(cte.total)} em virtude de `;
}

const NOMES = { remetente: 'remetente', destinatario: 'destinatário', expedidor: 'expedidor', recebedor: 'recebedor' };
const documentoDe = (p) => r.digitos(p && p.documento);

/** O substituto repete o original? d: normalizado; novas: { remetente, ..., tomador } lidas do cadastro. Pura. */
function conferirSubstituto(d, original, novas) {
	const p = [];
	for (const [campo, nome] of Object.entries(NOMES)) {
		if (documentoDe(novas[campo]) !== documentoDe(original[campo])) p.push(`O ${nome} do substituto tem de ser o mesmo do CT-e ${original.numero}${original[campo] ? ` (${original[campo].nome})` : ' (sem esta parte)'}.`);
	}
	if (d.inicio.uf !== original.inicio.uf || d.fim.uf !== original.fim.uf) p.push(`O substituto tem de manter as UFs do CT-e ${original.numero}: ${original.inicio.uf} para ${original.fim.uf}.`);
	if (d.servico !== original.servico) p.push(`O substituto tem de ter o mesmo tipo de serviço do CT-e ${original.numero} (${t.TIPOS_SERVICO[original.servico]}).`);
	const chaves = (docs) => docs.filter((x) => x.tipo === 'NFE').map((x) => x.chave).sort().join();
	if (chaves(d.documentos) !== chaves(original.documentos)) p.push(`O substituto tem de levar as mesmas NF-e do CT-e ${original.numero}.`);

	if (d.tomador.papel === '4' && novas.tomador) {
		const mesmo = original.tomador.papel === '4' && documentoDe(novas.tomador) === documentoDe(original.tomador.cliente);
		const papeis = [...Object.keys(NOMES).map((c) => original[c]), original.tomador.cliente].filter(Boolean).map((x) => raiz(x.documento));
		if (!mesmo && !papeis.includes(raiz(novas.tomador.documento))) p.push(`O novo tomador tem de ser uma das partes do CT-e ${original.numero} (remetente, destinatário, expedidor, recebedor ou o tomador).`);
		else if (!mesmo && original.tomador.uf && novas.tomador.uf !== original.tomador.uf) p.push(`O novo tomador tem de ser da mesma UF do tomador do CT-e ${original.numero} (${original.tomador.uf}).`);
	}
	return p;
}

/** Subcontratação e redespacho: quem paga é a transportadora do CT-e anterior (745), a mesma em todos eles. Pura. */
function conferirAnteriores(d, tomador) {
	if (!t.COM_ANTERIOR.includes(d.servico) || d.tipo === '1') return [];
	const emissores = [...new Set(d.documentos.filter((x) => x.tipo === 'CTE' && x.chave.length === 44).map((x) => x.chave.slice(6, 14)))];
	if (emissores.length > 1) return ['Os CT-e anteriores são de transportadoras diferentes: faça um CT-e para cada uma, porque o tomador é quem emitiu o CT-e anterior.'];
	if (emissores.length && tomador && raiz(tomador.documento) !== emissores[0]) return [`Na subcontratação e no redespacho, o tomador tem de ser a transportadora que emitiu o CT-e anterior, e não ${tomador.nome}.`];
	return [];
}

/** Complementos e substitutos do CT-e ainda válidos, fora o próprio que está sendo alterado. */
async function usosDoCte(id, { chave = '', menos = 0, transaction: tr = null } = {}) {
	const linhas = await b.consultar(`SELECT '1' tipo, c.NUMERO_CTE numero FROM ${PRI()}.cte_complementar x JOIN ${PRI()}.cad_cte c ON c.ID_CTE = x.LIG_ID_CTE
			WHERE x.ID_CTE_REFERENCIADO = :id AND c.TIPO_CTE = '1' AND c.ID_CTE <> :menos AND c.CANCELADA <> 'S' AND c.SITUACAO_CTE NOT IN ('C', 'D')
		UNION ALL SELECT '3', c.NUMERO_CTE FROM ${PRI()}.cte_documentos_anexos x JOIN ${PRI()}.cad_cte c ON c.ID_CTE = x.LIG_ID_CTE
			WHERE x.TIPO_DOC = 'SUB' AND (x.LIG_ID_NOTA = :id OR (:chave <> '' AND x.CHAVE_NFE = :chave)) AND c.TIPO_CTE = '3' AND c.ID_CTE <> :menos AND c.CANCELADA <> 'S' AND c.SITUACAO_CTE NOT IN ('C', 'D')`,
	{ id: n(id), chave, menos: n(menos) }, tr);
	return linhas.map((x) => ({ tipo: String(x.tipo), numero: n(x.numero) }));
}

/** Código do CT-e complementado ou substituído (0 = nenhum). */
async function codigoDaReferencia(id, tipo, tr = null) {
	if (!['1', '3'].includes(tipo)) return 0;
	const [x] = await b.consultar(tipo === '1'
		? `SELECT ID_CTE_REFERENCIADO c FROM ${PRI()}.cte_complementar WHERE LIG_ID_CTE = :id ORDER BY ID LIMIT 1`
		: `SELECT LIG_ID_NOTA c FROM ${PRI()}.cte_documentos_anexos WHERE LIG_ID_CTE = :id AND TIPO_DOC = 'SUB' ORDER BY ID LIMIT 1`, { id: n(id) }, tr);
	return x ? n(x.c) : 0;
}

/** Resumo do CT-e de origem para a tela e o log. */
async function resumo(codigo, tr = null) {
	if (!n(codigo)) return null;
	const [c] = await b.consultar(`SELECT c.ID_CTE codigo, c.NUMERO_CTE numero, TRIM(s.SERIE) serie, c.CHAVE_CTE chave, c.DATA_EMISSAO emissao, c.TOTAL_PRESTACAO_SERVICO total, TRIM(x.NOME) tomador
		FROM ${PRI()}.cad_cte c LEFT JOIN ${PRI()}.series s ON s.CODIGO = c.LIG_ID_SERIE LEFT JOIN ${b.PUB()}.cad_clie x ON x.CODIGO = c.LIG_ID_TOMADOR WHERE c.ID_CTE = :codigo`, { codigo: n(codigo) }, tr);
	if (!c) return null;
	const d = c.emissao instanceof Date ? new Date(c.emissao.getTime() - c.emissao.getTimezoneOffset() * 60000).toISOString() : c.emissao;
	return { codigo: n(c.codigo), numero: n(c.numero), serie: tx(c.serie), chave: r.digitos(c.chave), data_emissao: r.dataIso(d), total: n(c.total), tomador_nome: c.tomador || '' };
}

module.exports = { mesesDaChave, impedimentos, avisos, observacaoPadrao, conferirSubstituto, conferirAnteriores, usosDoCte, codigoDaReferencia, resumo };
