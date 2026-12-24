const tela = require('../../../controllers/ppcp/operacao_filtros');
const c = require('./comum');
const prod = require('./producao');
const { camposDaEtapa } = require('./producao_etapas');

/*
 * Fonte "Apontamentos de produção" do gerador de relatórios: um lançamento de produzido ou perdido por linha
 * (producao.apontamento_detalhe "d"), com a etapa ("op"), a ordem ("p") e o apontamento da etapa ("a"). Acesso da tela
 * Operações/Apontamentos (400.01). O lançamento sem produzido nem perdido (etapa só iniciada) fica de fora.
 *
 * O desktop nem sempre grava PRODUCAO no lançamento: a ordem vem do código de barras da etapa, como nas telas. O código
 * repetido em mais de uma etapa vale uma vez só. A data é a do fim do apontamento ou, sem ela, a do início, como em
 * utils/analise_producao.js.
 */

const { PROD, comBanco } = prod;
const DATA = "IF(d.DATA_FIM > '1900-01-01', d.DATA_FIM, d.DATA_INICIO)";
const colaborador = () => `(SELECT ${c.nomePessoa('v')} FROM ${c.PUB()}.cad_vend v WHERE v.CODIGO = d.USUARIO_ID AND d.USUARIO_ID > 0)`;
const fornecedor = () => `(SELECT ${c.nomeFornecedor('f')} FROM ${c.PUB()}.cad_forn f WHERE f.CODIGO = d.COD_FORNECEDOR AND d.COD_FORNECEDOR > 0)`;

function campos() {
	const l = 'Lançamento';
	return {
		data: c.data('Data do apontamento', DATA, l),
		hora: c.texto('Hora', l, "TIME_FORMAT(IF(d.DATA_FIM > '1900-01-01', d.HORA_FIM, d.HORA_INICIO), '%H:%i')", { agrupa: false }),
		produzido: c.quantidade('Produzido', l, 'd.PRODUZIDO', { ajuda: 'A mesma peça conta em cada etapa por que passa. Para o que ficou pronto, filtre a última etapa.' }),
		perdido: c.quantidade('Perdido', l, 'd.PERDIDO'),
		percentual_perda: {
			rotulo: '% de perda', grupo: l, tipo: 'percentual', agrupa: false, ajuda: 'Perdido dividido por produzido mais perdido.',
			sql: '(d.PERDIDO / NULLIF(d.PRODUZIDO + d.PERDIDO, 0) * 100)', razao: { parte: 'd.PERDIDO', total: '(d.PRODUZIDO + d.PERDIDO)', vezes: 100 },
		},
		colaborador: c.vinculo('Colaborador', l, 'd.USUARIO_ID', colaborador(), 'Sem colaborador', { distintos: 'Colaboradores' }),
		fornecedor: c.vinculo('Fornecedor (terceirizado)', l, 'd.COD_FORNECEDOR', fornecedor(), 'Sem fornecedor'),
		encerramento_parcial: c.sn('Encerramento parcial', l, "IF(d.ENCERRAMENTO_PARCIAL = 'S', 'S', 'N')"),
		...camposDaEtapa(),
		ultima_etapa: c.sn('Última etapa da ordem', 'Etapa', prod.ultimaEtapa('d.LIG_ID_OPERACAO')),
		...prod.camposDaOrdem(),
	};
}

/** Os filtros da tela sem os que somam a etapa inteira, mais os do lançamento. */
function filtros() {
	const { produzido, perdido, entradas, com_apontamento, ...daTela } = tela.campos();
	const g = 'Lançamento';
	return {
		produzido: { rotulo: 'Produzido', grupo: g, tipo: 'numero', sql: 'd.PRODUZIDO' },
		perdido: { rotulo: 'Perdido', grupo: g, tipo: 'numero', sql: 'd.PERDIDO' },
		colaborador: { rotulo: 'Colaborador', grupo: g, tipo: 'lista', sql: 'd.USUARIO_ID', semValor: '(IFNULL(d.USUARIO_ID, 0) = 0)' },
		fornecedor: { rotulo: 'Fornecedor (terceirizado)', grupo: g, tipo: 'texto', sql: `IFNULL(${fornecedor()}, '')` },
		encerramento_parcial: { rotulo: 'Encerramento parcial', grupo: g, tipo: 'sn', sql: "IF(d.ENCERRAMENTO_PARCIAL = 'S', 'S', 'N')" },
		ultima_etapa: { rotulo: 'Última etapa da ordem', grupo: 'Operação', tipo: 'sn', sql: prod.ultimaEtapa('d.LIG_ID_OPERACAO') },
		...prod.filtrosDaTela(daTela),
	};
}

module.exports = {
	chave: 'producao_apontamentos', nome: 'Apontamentos de produção', modulo: 'PPCP', nivel: 'lançamento de produção',
	descricao: 'O que foi produzido e perdido em cada dia, por etapa, célula, colaborador e produto.',
	registro: ['d.ID_APONTAMENTO'],
	inicial: { colunas: ['data', 'ordem', 'produto', 'etapa', 'celula', 'produzido', 'perdido'], totais: [{ campo: 'produzido', funcao: 'soma' }, { campo: 'perdido', funcao: 'soma' }] },
	datas: { data: { rotulo: 'Data do apontamento', sql: DATA } },
	opcoes: {},
	condicoes: () => ['(d.PRODUZIDO <> 0 OR d.PERDIDO <> 0)', 'p.CODIGO > 0'],
	de: (precisa = new Set()) => `${PROD()}.apontamento_detalhe d
	JOIN (SELECT COD_BARRAS, MIN(Id) Id FROM ${PROD()}.operacao_producao WHERE COD_BARRAS > '' GROUP BY COD_BARRAS) ob ON ob.COD_BARRAS = d.LIG_ID_OPERACAO
	JOIN ${PROD()}.operacao_producao op ON op.Id = ob.Id
	JOIN ${PROD()}.producoes p ON p.CODIGO = op.PRODUCAO
	${comBanco(tela.sql.JOIN_APONTAMENTO)}
	${prod.JUNCAO_PRODUTO()}
	${prod.juncoes(precisa)}`,
	campos, filtros,
	listas: async (req) => {
		const r = await prod.listasDaTela(req, tela.catalogo, filtros());
		return { ...r, listas: { ...r.listas, colaborador: r.listas.responsavel } };
	},
	acesso: prod.acesso('400.01'),
};
