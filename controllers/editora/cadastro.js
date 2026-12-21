const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');

/*
 * Parte HTTP dos cadastros do módulo Editora (permissão, leitura da requisição, resposta e log). As regras ficam em
 * services/editora/<cadastro>.js. Cada cadastro usa as funções da permissão do desktop:
 *   .01 Consultar, .02 Novo, .03 Alterar, .04 Excluir (os relatórios, .05, são conferidos na exportação do SAX Web).
 *
 *   GET    /editora/<cadastro>            listagem (.01): texto, avancado, colunas, ordem, offset, limit, somente_total=1
 *   GET    /editora/<cadastro>/filtros    catálogo do filtro avançado
 *   GET    /editora/<cadastro>/:id        registro completo (.01)
 *   POST   /editora/<cadastro>            novo (.02)
 *   PUT    /editora/<cadastro>/:id        alterar (.03)
 *   DELETE /editora/<cadastro>/:ids       excluir, tudo ou nada (.04)
 *
 * A consulta (.01) não é exigida na listagem para os modais de busca de outras telas (ex.: a periodicidade nas tabelas
 * de preço), como manda o padrão: só a leitura do registro completo e as gravações conferem a permissão.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Editora &gt; Cadastro';

/**
 * Cria os handlers de um cadastro.
 * @param {object} o { servico, codigo: '401', item: '401 - Tipo de Periódico', tabela: 'editora_tipoperiodico', entidade, plural, artigo: 'o'|'a' }
 */
function criar(o) {
	const s = o.servico;
	const LOG = { tabela: o.tabela, entidade: o.entidade, rotulos: s.ROTULOS };
	const FUNCOES = { '01': 'Consultar', '02': 'Novo', '03': 'Alterar', '04': 'Excluir' };
	const ACOES = { '01': 'consultar', '02': 'cadastrar', '03': 'alterar', '04': 'excluir' };

	async function permitido(req, res, funcao) {
		const codigo = `${o.codigo}.${funcao}`;
		if (await helper.verificarPermissao(codigo, req.userId)) return true;
		res.status(403).json({
			message: `Você não tem permissão para ${ACOES[funcao]} ${o.plural}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${o.item} &gt; Marcar ${FUNCOES[funcao]} (${codigo})</small>`,
			permissao: codigo,
		});
		return false;
	}

	function responderErro(res, erro, contexto) {
		if (erro instanceof ErroBaixa) {
			const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
			return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
		}
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error(`Editora (${o.entidade}): erro ao ${contexto}:`, erro);
		return res.status(500).json({ message: `Não foi possível ${contexto}.` });
	}

	const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;

	return {
		async index(req, res) {
			try {
				const catalogo = s.colunas();
				const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
				res.json(await s.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
			} catch (erro) {
				responderErro(res, erro, `carregar ${o.artigo}s ${o.plural}`);
			}
		},

		async filtros(req, res) {
			try {
				const opcoes = await s.opcoes();
				const campos = catalogoPublico(s.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
				res.json({ campos, atalhos: s.ATALHOS, limites: s.LIMITES });
			} catch (erro) {
				responderErro(res, erro, 'carregar os filtros avançados');
			}
		},

		async read(req, res) {
			if (!await permitido(req, res, '01')) return;
			try {
				const r = await s.ler(codigoDe(req.params.id));
				if (!r) return res.status(404).json({ message: `${o.entidade} não encontrad${o.artigo}.` });
				res.json(r);
			} catch (erro) {
				responderErro(res, erro, `carregar ${o.artigo} ${s.nome}`);
			}
		},

		async gravar(req, res, codigo) {
			if (!await permitido(req, res, codigo ? '03' : '02')) return;
			try {
				const { antes, depois } = await s.gravar(codigo, req.body || {});
				await auditoria.registrar(req, {
					...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: s.paraLog(antes), depois: s.paraLog(depois), descricao: s.descricao(depois),
				});
				res.status(antes ? 200 : 201).json({ codigo: depois.codigo, message: `${o.entidade} ${s.descricao(depois)} gravad${o.artigo}.` });
			} catch (erro) {
				responderErro(res, erro, `gravar ${o.artigo} ${s.nome}`);
			}
		},

		async delete(req, res) {
			if (!await permitido(req, res, '04')) return;
			try {
				const excluidos = await s.excluir(String(req.params.id).split(',').map(codigoDe));
				for (const r of excluidos) {
					await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: s.paraLog(r), descricao: s.descricao(r) });
				}
				res.json({ message: `${excluidos.length} ${excluidos.length === 1 ? s.nome : o.plural} excluíd${o.artigo}(s).`, excluidos: excluidos.map((r) => r.codigo) });
			} catch (erro) {
				responderErro(res, erro, `excluir ${o.artigo}s ${o.plural}`);
			}
		},
	};
}

const tipoPeriodico = criar({
	servico: require('../../services/editora/tipo_periodico'), codigo: '401', item: '401 - Tipo de Periódico',
	tabela: 'editora_tipoperiodico', entidade: 'Tipo de periódico', plural: 'tipos de periódico', artigo: 'o',
});
const periodicidade = criar({
	servico: require('../../services/editora/periodicidade'), codigo: '402', item: '402 - Periodicidade',
	tabela: 'editora_periodicidade', entidade: 'Periodicidade', plural: 'periodicidades', artigo: 'a',
});
const midia = criar({
	servico: require('../../services/editora/midia'), codigo: '404', item: '404 - Mídias',
	tabela: 'editora_midias', entidade: 'Mídia', plural: 'mídias', artigo: 'a',
});
const periodicoServico = require('../../services/editora/periodico');
const periodico = criar({
	servico: periodicoServico, codigo: '403', item: '403 - Periódico',
	tabela: 'editora_periodico', entidade: 'Periódico', plural: 'periódicos', artigo: 'o',
});

/** GET /editora/periodico/midias — mídias da Editora para o plano de assinatura (lista pequena, sem permissão própria). */
periodico.midias = async function (req, res) {
	try {
		res.json(await periodicoServico.midias(req.query));
	} catch (erro) {
		console.error('Editora: erro ao carregar as mídias:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as mídias.' });
	}
};

module.exports = { criar, tipoPeriodico, periodicidade, periodico, midia };
