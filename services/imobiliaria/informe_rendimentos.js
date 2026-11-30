const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Imobiliária > Imposto de renda > Informe de rendimentos (SAX desktop: IMOBILIARIA/forms_relatorio/u_relInformeRendimentos.pas
 * e RELATORIO/arquivos_de_relatorio/relatorioInformeRendimentos.fr3): dados do "Comprovante de rendimentos pagos e de
 * retenção de IRF - aluguéis", sem HTTP. O PDF é montado no front (Dompdf), no layout do .fr3.
 *
 * Fonte: o movimento gerado do ano (mvto_irpf_dimob), um informe por empresa + proprietário + locatário + imóvel + locação,
 * com os meses (competência) somados: valor bruto (BASE_CALCULO), taxa de administração (VALOR_TAXA), rendimento
 * tributado (bruto - taxa), IRRF (VALOR_IR) e líquido (bruto - taxa - IRRF); só os meses com algum valor.
 * Exercício: o do par em mvto_irpf_cnpj (o ano seguinte, se não houver). Imóvel(is): os da locação.
 * Como o .fr3, cada proprietário, locatário e imóvel começa numa página nova.
 *
 * Empresas liberadas ao usuário: "Todas" são as liberadas; empresa não liberada responde 404.
 */

class ErroInforme extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const PUB = () => `\`${bancoEmpresa.prefixo()}_publico\``;
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const centavos = (v) => Math.round((Number(v) || 0) * 100) / 100;
const inteiro = (v) => { const x = parseInt(v, 10); return Number.isFinite(x) && x > 0 ? x : 0; };
const MESES = ['', 'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

/** Filtros do informe. q: { filial (0 = todas as liberadas), ano, proprietario, locatario, imovel }. */
async function filtros(q = {}, acesso = {}) {
	const erros = [];
	const f = { filial: inteiro(q.filial), ano: inteiro(q.ano), proprietario: inteiro(q.proprietario), locatario: inteiro(q.locatario), imovel: inteiro(q.imovel) };
	if (!f.ano) erros.push('Informe o ano-calendário.');
	if (f.filial && Array.isArray(acesso.filiais) && !acesso.filiais.includes(f.filial)) {
		throw new ErroInforme('nao_encontrado', `A empresa ${f.filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}
	if (erros.length) throw new ErroInforme('invalido', erros.join(' '), { erros });
	return f;
}

function condicao(f, acesso = {}) {
	const where = ['a.EXERCICIO = :ano'];
	const repl = { ano: f.ano };
	if (f.filial) { where.push('a.LIG_ID_FILIAL = :filial'); repl.filial = f.filial; }
	if (Array.isArray(acesso.filiais)) where.push(acesso.filiais.length ? `a.LIG_ID_FILIAL IN (${acesso.filiais.map(n).join(',')})` : '1 = 0');
	if (f.locatario) { where.push('a.LIG_ID_LOCATARIO = :locatario'); repl.locatario = f.locatario; }
	if (f.proprietario) { where.push('a.LIG_ID_PROPRIETARIO = :prop'); repl.prop = f.proprietario; }
	if (f.imovel) { where.push('a.LIG_ID_IMOVEL = :imovel'); repl.imovel = f.imovel; }
	return { sql: where.join(' AND '), repl };
}

/** Quantidade de informes e de proprietários (para decidir se o PDF sai na hora ou em segundo plano). */
async function contar(q = {}, acesso = {}) {
	const f = await filtros(q, acesso);
	const c = condicao(f, acesso);
	const [x] = await consultar(`SELECT COUNT(DISTINCT a.LIG_ID_FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCATARIO, a.LIG_ID_IMOVEL, a.LIG_ID_LOCACAO) informes,
			COUNT(DISTINCT a.LIG_ID_PROPRIETARIO) proprietarios
		FROM mvto_irpf_dimob a WHERE ${c.sql} AND (a.BASE_CALCULO + a.VALOR_TAXA + a.VALOR_IR) > 0`, c.repl);
	return { informes: n(x && x.informes), proprietarios: n(x && x.proprietarios) };
}

async function empresa(filial) {
	const [e] = await consultar(`SELECT FILIAL codigo, TRIM(RAZAO_SOCIAL) razao_social, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(CNPJ) cnpj,
		TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade, TRIM(ESTADO) estado
		FROM empresas WHERE FILIAL = :f`, { f: n(filial) });
	return e ? { ...e, codigo: n(e.codigo) } : null;
}

/**
 * GET /informe_rendimentos — os informes (um por empresa + proprietário + locatário + imóvel + locação) com os meses e os
 * totais, na ordem do .fr3, e as empresas (fonte pagadora) que aparecem neles.
 */
async function gerar(q = {}, acesso = {}) {
	const f = await filtros(q, acesso);
	const c = condicao(f, acesso);
	const linhas = await consultar(`SELECT a.LIG_ID_FILIAL filial, a.LIG_ID_PROPRIETARIO proprietario, a.LIG_ID_LOCATARIO locatario, a.LIG_ID_IMOVEL imovel,
			a.LIG_ID_LOCACAO locacao, MAX(b.EXERCICIO_IR) exercicio_ir, TRIM(MAX(c.NOME)) locatario_nome, TRIM(MAX(c.CPF)) locatario_documento,
			TRIM(MAX(c.CIDADE)) locatario_cidade, TRIM(MAX(c.ESTADO)) locatario_uf, TRIM(MAX(fo.RAZAO_SOCIAL)) proprietario_nome,
			TRIM(MAX(fo.CNPJ)) proprietario_documento, TRIM(MAX(bo.NUMERO)) imovel_nome, TRIM(MAX(e.NOME_FANTASIA)) empresa_fantasia
		FROM mvto_irpf_dimob a
		LEFT JOIN mvto_irpf_cnpj b ON b.EXERCICIO = a.EXERCICIO AND b.LIG_ID_FILIAL = a.LIG_ID_FILIAL AND b.LIG_ID_PROPRIETARIO = a.LIG_ID_PROPRIETARIO
			AND b.LIG_ID_LOCATARIO = a.LIG_ID_LOCATARIO
		LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = a.LIG_ID_LOCATARIO
		LEFT JOIN ${PUB()}.cad_forn fo ON fo.CODIGO = a.LIG_ID_PROPRIETARIO
		LEFT JOIN boxes bo ON bo.ID_BOX = a.LIG_ID_IMOVEL AND bo.LIG_ID_FILIAL = a.LIG_ID_FILIAL
		JOIN empresas e ON e.FILIAL = a.LIG_ID_FILIAL
		WHERE ${c.sql}
		GROUP BY a.LIG_ID_FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCATARIO, a.LIG_ID_IMOVEL, a.LIG_ID_LOCACAO
		ORDER BY a.LIG_ID_FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCATARIO, a.LIG_ID_IMOVEL, a.LIG_ID_LOCACAO`, c.repl);
	if (!linhas.length) {
		return { filtros: f, empresas: {}, informes: [], qtd_informes: 0, qtd_proprietarios: 0, total: zerado() };
	}
	// Meses de todos os informes numa consulta (somados por competência, só as linhas com algum valor, como o .fr3)
	const meses = await consultar(`SELECT a.LIG_ID_FILIAL filial, a.LIG_ID_PROPRIETARIO proprietario, a.LIG_ID_LOCATARIO locatario, a.LIG_ID_IMOVEL imovel,
			a.LIG_ID_LOCACAO locacao, a.COMPETENCIA competencia, SUM(a.BASE_CALCULO) bruto, SUM(a.VALOR_TAXA) taxa, SUM(a.VALOR_IR) ir
		FROM mvto_irpf_dimob a WHERE ${c.sql} AND (a.BASE_CALCULO + a.VALOR_TAXA + a.VALOR_IR) > 0
		GROUP BY a.LIG_ID_FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCATARIO, a.LIG_ID_IMOVEL, a.LIG_ID_LOCACAO, a.COMPETENCIA
		ORDER BY a.COMPETENCIA`, c.repl);
	const porInforme = new Map();
	for (const m of meses) {
		const k = `${n(m.filial)}|${n(m.proprietario)}|${n(m.locatario)}|${n(m.imovel)}|${n(m.locacao)}`;
		if (!porInforme.has(k)) porInforme.set(k, []);
		const bruto = centavos(m.bruto);
		const taxa = centavos(m.taxa);
		const ir = centavos(m.ir);
		porInforme.get(k).push({ competencia: n(m.competencia), mes: MESES[n(m.competencia)] || '', bruto, taxa, tributado: centavos(bruto - taxa), ir, liquido: centavos(bruto - taxa - ir) });
	}
	// Imóveis de cada locação (locacao_imoveis + boxes), separados por vírgula
	const locacoes = [...new Set(linhas.map((l) => n(l.locacao)).filter(Boolean))];
	const imoveis = new Map();
	for (let i = 0; i < locacoes.length; i += 500) {
		const bloco = locacoes.slice(i, i + 500);
		const lista = await consultar(`SELECT c.LIG_ID_LOCACAO locacao, TRIM(b.NUMERO) nome FROM locacao_imoveis c JOIN boxes b ON b.ID_BOX = c.LIG_ID_IMOVEL
			WHERE c.LIG_ID_LOCACAO IN (${bloco.join(',')}) ORDER BY c.LIG_ID_LOCACAO, c.ID_CONTROLE`).catch(() => consultar(`SELECT c.LIG_ID_LOCACAO locacao,
			TRIM(b.NUMERO) nome FROM locacao_imoveis c JOIN boxes b ON b.ID_BOX = c.LIG_ID_IMOVEL WHERE c.LIG_ID_LOCACAO IN (${bloco.join(',')})`));
		for (const x of lista) imoveis.set(n(x.locacao), [...(imoveis.get(n(x.locacao)) || []), t(x.nome)]);
	}

	const empresas = {};
	const informes = [];
	const total = zerado();
	const props = new Set();
	for (const l of linhas) {
		const k = `${n(l.filial)}|${n(l.proprietario)}|${n(l.locatario)}|${n(l.imovel)}|${n(l.locacao)}`;
		const lista = porInforme.get(k) || [];
		if (!lista.length) continue;
		if (!empresas[n(l.filial)]) empresas[n(l.filial)] = await empresa(n(l.filial));
		const tot = zerado();
		for (const m of lista) for (const campo of Object.keys(tot)) tot[campo] = centavos(tot[campo] + m[campo]);
		for (const campo of Object.keys(total)) total[campo] = centavos(total[campo] + tot[campo]);
		props.add(n(l.proprietario));
		informes.push({
			filial: n(l.filial), empresa_fantasia: t(l.empresa_fantasia), ano: f.ano, exercicio_ir: n(l.exercicio_ir) || f.ano + 1,
			proprietario: n(l.proprietario), proprietario_nome: t(l.proprietario_nome) || `Fornecedor ${n(l.proprietario)}`,
			proprietario_documento: t(l.proprietario_documento), locatario: n(l.locatario), locatario_nome: t(l.locatario_nome) || `Cliente ${n(l.locatario)}`,
			locatario_documento: t(l.locatario_documento), locatario_cidade: t(l.locatario_cidade), locatario_uf: t(l.locatario_uf),
			locacao: n(l.locacao), imovel: n(l.imovel), imovel_nome: t(l.imovel_nome),
			imoveis: (imoveis.get(n(l.locacao)) || []).join(',') || t(l.imovel_nome),
			meses: lista, totais: tot,
		});
	}
	return { filtros: f, empresas, informes, qtd_informes: informes.length, qtd_proprietarios: props.size, total };
}

function zerado() {
	return { bruto: 0, taxa: 0, tributado: 0, ir: 0, liquido: 0 };
}

/** GET /informe_rendimentos/opcoes — empresas liberadas, a empresa inicial e o ano padrão (ano passado, como o desktop). */
function opcoes(empresas, filialDoLogin = 0) {
	return {
		empresas,
		filial_inicial: empresas.some((e) => e.filial === n(filialDoLogin)) ? n(filialDoLogin) : 0,
		ano_inicial: new Date().getFullYear() - 1,
	};
}

module.exports = { ErroInforme, gerar, contar, opcoes, filtros, MESES };
