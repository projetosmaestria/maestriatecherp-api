const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const regras = require('./regras');
const { LIMITE_EXPORTACAO } = require('./tabelas');
const fotos = require('../../../controllers/compra/produto_fotos');

/*
 * Exportar Produtos (VENDAS/u_exportarProdutos do desktop): a planilha de produtos para a Precode, com as mesmas
 * colunas do desktop, incluindo uma coluna por característica de grade e por característica técnica. Só leitura.
 *
 * Diferenças do desktop (erros corrigidos): as colunas das características saem com o nome certo mesmo com espaço ou
 * acento (no desktop o nome virava parte do SQL e a exportação falhava); o arquivo (CSV com ";" ou Excel, gerado no front) tem aspas quando o
 * texto tem ";" (o desktop apagava o ";"); a foto sai pelo nome do arquivo (foto gravada no banco não vai para a planilha).
 */

/** Colunas fixas, na ordem do desktop; as das características entram depois de GRADE e de PESO. */
const ANTES_GRADE = ['CODIGO', 'IDENTIFICACAO_1', 'IDENTIFICACAO_2', 'NUM_FABRICANTE', 'DESCRICAO_ECOMMERCE', 'OBSERVACOES1', 'GRUPO', 'SUBGRUPO', 'GRADE'];
const DEPOIS = ['GARANTIA', 'NCM', 'APLICACAO', 'DESCRICAO', 'InfoHTML', 'FOTO', 'data_cadastro'];

function condicoes(f) {
	const w = [];
	if (f.grupo) w.push('p.GRUPO = :grupo');
	if (f.subgrupo) w.push('p.SUBGRUPO = :subgrupo');
	if (f.marca) w.push('p.MARCA = :marca');
	if (f.categoria) w.push('p.CATEGORIA = :categoria');
	if (f.grade) w.push('p.GRADE = :grade');
	if (f.ativos) w.push("p.ATIVO = 'S'");
	if (f.destacados) w.push("p.DESTACAR = 'S'");
	if (f.de) w.push('p.DATA_RECAD >= :de');
	if (f.ate) w.push('p.DATA_RECAD <= :ate');
	return w.length ? `AND ${w.join(' AND ')}` : '';
}

/** Nome do arquivo da foto (a coluna guarda o caminho; a imagem gravada no próprio banco fica em branco). */
const fotoTexto = (v) => { const c = fotos.conteudoFoto(v); return c.tipo === 'arquivo' ? c.nome : ''; };

/** Linhas da exportação: { colunas, linhas (vetores), total }. */
async function gerar(q) {
	const f = regras.filtrosExportacao(q);
	const PUB = b.PUB();
	const [conta] = await b.consultar(`SELECT COUNT(*) n FROM ${PUB}.cad_prod p WHERE 1 = 1 ${condicoes(f)}`, f);
	if (Number(conta.n) > LIMITE_EXPORTACAO) throw new ErroBaixa(422, `Os filtros trazem ${Number(conta.n).toLocaleString('pt-BR')} produtos; exporte até ${LIMITE_EXPORTACAO.toLocaleString('pt-BR')} por vez (use mais filtros).`);
	const base = await b.consultar(`SELECT p.CODIGO codigo, p.NUM_ORIGINAL ident1, p.OUTRO_COD ident2, p.NUM_FABRICANTE barras, p.DESCRICAO_ECOMMERCE ecommerce, p.OBSERVACOES1 obs1,
			g.NOME grupo, s.DESCRICAO subgrupo, p.GRADE grade, m.DESCRICAO marca, p.PESO peso, p.GARANTIA garantia, n.NCM ncm, p.APLICACAO aplicacao,
			p.DESCRICAO descricao, p.INFORMACAO_HTML info, DATE_FORMAT(p.DATA_CADASTRO, '%Y-%m-%d') cadastro
		FROM ${PUB}.cad_prod p
		LEFT JOIN ${PUB}.cad_pgru g ON g.CODIGO = p.GRUPO
		LEFT JOIN ${PUB}.subgrupos s ON s.CODIGO = p.SUBGRUPO AND s.COD_GRUPO = p.GRUPO
		LEFT JOIN ${PUB}.cad_pmar m ON m.CODIGO = p.MARCA
		LEFT JOIN ${PUB}.class_fiscal n ON n.CODIGO = p.CLASS_FISCAL
		WHERE 1 = 1 ${condicoes(f)} ORDER BY p.CODIGO`, f);
	const caracGrade = await b.consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM ${PUB}.carac_grade ORDER BY CODIGO`);
	const caracTec = await b.consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM ${PUB}.caracteristicas ORDER BY CODIGO`);
	const codigos = base.map((p) => Number(p.codigo));
	const valoresGrade = new Map();
	const valoresTec = new Map();
	const primeiraFoto = new Map();
	for (let i = 0; i < codigos.length; i += 2000) {
		const l = codigos.slice(i, i + 2000);
		for (const x of await b.consultar(`SELECT PRODUTO p, CARAC c, VALOR v FROM ${PUB}.itens_grade WHERE PRODUTO IN (:l)`, { l })) valoresGrade.set(`${x.p}|${x.c}`, regras.texto(x.v));
		for (const x of await b.consultar(`SELECT PRODUTO p, CARAC c, VALOR v FROM ${PUB}.carac_prod WHERE PRODUTO IN (:l)`, { l })) valoresTec.set(`${x.p}|${x.c}`, regras.texto(x.v));
		// Só o nome do arquivo (até 255 bytes): foto gravada no próprio banco não é lida
		for (const x of await b.consultar(`SELECT f.PRODUTO p, IF(LENGTH(f.FOTO) <= 255, f.FOTO, NULL) foto FROM ${PUB}.fotos_prod f
			JOIN (SELECT PRODUTO, MIN(SEQ) seq FROM ${PUB}.fotos_prod WHERE PRODUTO IN (:l) GROUP BY PRODUTO) m ON m.PRODUTO = f.PRODUTO AND m.seq = f.SEQ`, { l })) {
			if (!primeiraFoto.has(Number(x.p))) primeiraFoto.set(Number(x.p), x.foto);
		}
	}
	const colunas = [...ANTES_GRADE, ...caracGrade.map((c) => c.descricao), 'marca', 'PESO', ...caracTec.map((c) => c.descricao), ...DEPOIS];
	const linhas = base.map((p) => [
		Number(p.codigo), regras.texto(p.ident1), regras.texto(p.ident2), regras.texto(p.barras), regras.texto(p.ecommerce), regras.semTags(p.obs1),
		regras.texto(p.grupo), regras.texto(p.subgrupo), Number(p.grade) || 0,
		...caracGrade.map((c) => valoresGrade.get(`${p.codigo}|${c.codigo}`) || ''),
		regras.texto(p.marca), Number(p.peso) || 0,
		...caracTec.map((c) => valoresTec.get(`${p.codigo}|${c.codigo}`) || ''),
		Number(p.garantia) || 0, regras.texto(p.ncm), regras.semTags(p.aplicacao), regras.texto(p.descricao), regras.semTags(Buffer.isBuffer(p.info) ? p.info.toString('latin1') : p.info),
		fotoTexto(primeiraFoto.get(Number(p.codigo))), p.cadastro || '',
	]);
	return { colunas, linhas, total: linhas.length };
}


module.exports = { gerar };
