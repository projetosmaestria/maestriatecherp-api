const grades = require('../../services/mala_direta/grades');
const { ErroMalaDireta, enumParaTela, COPIAS, MAX_LISTAGEM, MAX_COPIAS } = require('../../services/mala_direta/comum');
const { criarBase, decodificar, pk } = require('./base');

/*
 * Mala direta de grades (SAX desktop: TForm_EtiqGrades): só a parte HTTP. Regras e consultas em
 * services/mala_direta/grades/; o PDF sai por POST /etiquetas/gerar com a origem GRADE. Permissão 018.01, a do desktop.
 *
 *   GET /mala_direta/grades          grades do cadastro (filtros) ou de um documento
 *   GET /mala_direta/grades/opcoes   grupos/subgrupos, marcas, tabelas de preço da etiqueta e enums
 *   GET /mala_direta/grades/linha    uma grade avulsa
 */
const { rota } = criarBase({ codigo: '018.01', item: '018 - Grades', nome: 'grades' });

const paraTela = (l) => ({ ...l, id: pk(l.id), documento: l.documento ? { ...l.documento, id: pk(l.documento.id) } : null });

module.exports.listar = rota('listar as grades', async (req) => {
	const r = await grades.listar(req, grades.filtros(req.query, decodificar));
	return { ...r, data: r.data.map(paraTela) };
});

module.exports.opcoes = rota('carregar as opções da mala direta', async (req) => ({
	...await grades.opcoes(req),
	origens: enumParaTela(grades.ORIGENS), copias: enumParaTela(COPIAS), situacoes: enumParaTela(grades.SITUACOES), indexados: enumParaTela(grades.INDEXADOS),
	ordens: enumParaTela(grades.ORDENS), max_listagem: MAX_LISTAGEM, max_copias: MAX_COPIAS,
}));

module.exports.linha = rota('acrescentar a grade', async (req) => {
	const r = grades.registroDaGeracao({ ...req.query, id: req.query.grade, documento: null }, decodificar);
	if (!r.codigo) throw new ErroMalaDireta('Escolha a grade.');
	if (r.copias < 1) throw new ErroMalaDireta('O número de cópias deve ser maior que zero.');
	return paraTela(await grades.linhaAvulsa(req, r));
});
