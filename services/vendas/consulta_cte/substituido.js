const b = require('../../fiscal/sysnf/banco');
const { ErroBaixa } = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { titulosDoCte, excluirTitulos } = require('../../fiscal/sysnf/cte_cancelado');
const consulta = require('./consulta');

/*
 * Títulos a receber em aberto do CT-e que foi substituído. O substituto gera os recebimentos dele, então os do original
 * cobrariam o frete duas vezes. O desktop não trata: aqui o usuário confirma quais saem, e só depois de a SEFAZ autorizar o
 * substituto (antes disso, o CT-e que vale ainda é o original).
 *
 * Título recebido ou com boleto registrado no banco nunca é excluído: volta em `titulos_mantidos` com o motivo.
 */
const PRI = () => bancoEmpresa.banco('principal');
const int = (v) => Math.trunc(Number(v)) || 0;
const digitos = (v) => String(v || '').replace(/\D/g, '');
const ehSubstituto = (c) => String(c.tipo) === '3';

/** O que impede mexer nos títulos. substituto e original: consulta.lerCte; chaveAnexo: a chave gravada no documento SUB. Pura. */
function impedimentos(substituto, original, chaveAnexo = '') {
	const p = [];
	if (substituto.situacao !== 'A' || substituto.cancelada) p.push('O CT-e de substituição ainda não está autorizado: até lá, vale o CT-e original.');
	if (!original) return [...p, 'O CT-e substituído não está no MaestriaTech.'];
	// O código do documento SUB pode ter vindo de outro sistema: sem a chave conferir, os títulos seriam de outro CT-e
	if (digitos(chaveAnexo).length === 44 && digitos(original.chave) !== digitos(chaveAnexo)) p.push(`A chave do CT-e substituído não é a do CT-e ${original.numero}: confira os recebimentos no financeiro.`);
	if (substituto.ambiente_nome === 'Homologação' && original.ambiente_nome !== 'Homologação') p.push('O CT-e de substituição é de homologação, sem valor fiscal: os recebimentos do original continuam valendo.');
	return p;
}

/** Substituto (já lido e liberado), original e impedimentos; 422 quando o CT-e não é de substituição. */
async function carregar(substituto, ctx, t = null) {
	if (!ehSubstituto(substituto)) throw new ErroBaixa(422, 'Este CT-e não é de substituição.');
	const [anexo] = await b.consultar(`SELECT LIG_ID_NOTA AS codigo, TRIM(CHAVE_NFE) AS chave FROM ${PRI()}.cte_documentos_anexos
		WHERE LIG_ID_CTE = :id AND TIPO_DOC = 'SUB' ORDER BY ID LIMIT 1`, { id: int(substituto.id) }, t);
	let original = null;
	if (anexo && int(anexo.codigo) && int(anexo.codigo) !== int(substituto.id)) {
		try { original = await consulta.lerCte(int(anexo.codigo), ctx, t); } catch (e) { if (e.status !== 404) throw e; }
	}
	return { original, impedimentos: impedimentos(substituto, original, anexo && anexo.chave) };
}

/** Prévia: { pode, impedimentos, original: { id, numero, serie }, titulos (podem sair), titulos_mantidos }. */
async function previa(substituto, ctx) {
	const d = await carregar(substituto, ctx);
	const titulos = d.original ? await titulosDoCte(d.original.id) : [];
	const livres = titulos.filter((x) => !x.impede);
	return {
		pode: !d.impedimentos.length && livres.length > 0, impedimentos: d.impedimentos,
		numero: substituto.numero, serie: substituto.serie,
		original: d.original && { id: d.original.id, numero: d.original.numero, serie: d.original.serie },
		titulos: livres.map(({ codigo, parcela, valor, vencimento }) => ({ codigo, parcela, valor, vencimento })),
		titulos_mantidos: titulos.filter((x) => x.impede).map((x) => ({ codigo: x.codigo, motivo: x.impede })),
	};
}

/** Quantos títulos do original ainda podem ser cancelados (0 quando não se aplica): é o que faz o botão aparecer na prévia. */
async function pendentes(cte, ctx) {
	if (!ehSubstituto(cte) || cte.situacao !== 'A' || cte.cancelada) return 0;
	const p = await previa(cte, ctx);
	return p.pode ? p.titulos.length : 0;
}

/** Exclui os títulos confirmados na tela. codigos: só esses saem, mesmo que o original tenha outros em aberto. */
async function cancelarTitulos(substituto, codigos, ctx) {
	const lista = [...new Set((Array.isArray(codigos) ? codigos : []).map(int).filter((x) => x > 0))];
	if (!lista.length) throw new ErroBaixa(422, 'Escolha os títulos que serão cancelados.');
	return b.emTransacao(null, async (t) => {
		const d = await carregar(substituto, ctx, t);
		if (d.impedimentos.length) throw new ErroBaixa(422, d.impedimentos.join(' '));
		const doOriginal = new Set((await titulosDoCte(d.original.id, t)).map((x) => x.codigo));
		const outros = lista.filter((x) => !doOriginal.has(x));
		if (outros.length) throw new ErroBaixa(409, `Os títulos do CT-e ${d.original.numero} mudaram (${outros.join(', ')} não está mais nele): abra de novo e confira.`);
		return { original: d.original, ...(await excluirTitulos(d.original.id, t, lista)) };
	});
}

module.exports = { impedimentos, previa, pendentes, cancelarTitulos };
