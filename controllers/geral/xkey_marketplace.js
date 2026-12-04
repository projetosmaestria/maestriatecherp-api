const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/geral/xkey_marketplace');

/*
 * Vendas > Integração Xkey Marketplace: Categorias, SubCategorias e Canais Vendas (só a parte HTTP). O mesmo
 * controller atende os três cadastros (:cadastro = categorias | subcategorias | canais); as regras ficam em
 * services/geral/xkey_marketplace.
 *
 *   GET    /xkey_marketplace/:cadastro                         listagem (texto, avancado, colunas, ordem, offset, limit)
 *   GET    /xkey_marketplace/:cadastro/filtros                 catálogo do filtro avançado, colunas, formulário e permissões
 *   GET    /xkey_marketplace/:cadastro/referencias/:campo      busca do campo de referência (categoria, tabela de preço)
 *   GET    /xkey_marketplace/:cadastro/:id                     registro completo (com o uso)
 *   POST   /xkey_marketplace/:cadastro                         novo
 *   PUT    /xkey_marketplace/:cadastro/:id                     alterar
 *   DELETE /xkey_marketplace/:cadastro/:ids                    excluir, tudo ou nada (recusa o que está em uso)
 * Permissões: Canais Vendas 489.01 (consulta), .02 (novo), .03 (alterar), .04 (excluir), como no desktop.
 * Categorias e SubCategorias não têm permissão no desktop: vale o login.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 489 - Canais de Venda Plug4Market';
const NOMES = { acessar: 'Consulta', novo: 'Novo', alterar: 'Alterar', excluir: 'Excluir' };

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`MaestriaTech Marketplace: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

/** O que o usuário pode fazer no cadastro (sem permissões no desktop: tudo). */
async function permissoes(def, userId) {
	if (!def.permissoes) return { acessar: true, novo: true, alterar: true, excluir: true };
	const pares = await Promise.all(Object.entries(def.permissoes).map(async ([k, p]) => [k, await helper.verificarPermissao(p, userId)]));
	return Object.fromEntries(pares);
}

/**
 * Rota de um cadastro: resolve :cadastro (404 se não existe), confere a permissão `exige` (e a de acesso) e entrega
 * ao `executar` a definição e as permissões.
 */
const rota = (contexto, exige, executar) => async (req, res) => {
	const def = servico.definicao(req.params.cadastro);
	if (!def) return res.status(404).json({ message: 'Cadastro não encontrado.' });
	try {
		const pode = await permissoes(def, req.userId);
		for (const p of ['acessar', exige].filter(Boolean)) {
			if (!pode[p]) {
				const codigo = def.permissoes[p];
				return res.status(403).json({
					message: `Você não tem permissão para ${p === 'acessar' ? 'consultar' : p} ${def.plural}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${NOMES[p]} (${codigo})</small>`,
					permissao: codigo,
				});
			}
		}
		return await executar(req, res, def, pode);
	} catch (erro) {
		return responderErro(res, erro, contexto);
	}
};

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
/** Registro como aparece no log (os rótulos dos campos e o nome das referências). */
function paraLog(def, r) {
	if (!r) return null;
	const out = {};
	for (const [chave, c] of Object.entries(def.campos)) {
		if (c.tipo === 'referencia') out[chave] = r[chave] ? `${r[chave]} - ${r[c.referencia.extra] || ''}` : '';
		else if (c.tipo === 'opcao') out[chave] = c.opcoes[r[chave]] || r[chave];
		else out[chave] = r[chave];
	}
	return out;
}
const rotulos = (def) => Object.fromEntries(Object.entries(def.campos).map(([k, c]) => [k, c.rotulo]));
const registrar = (req, def, acao, codigo, antes, depois) => auditoria.registrar(req, {
	tabela: def.tabelaLog, entidade: def.entidade, registroId: codigo, acao, antes: paraLog(def, antes), depois: paraLog(def, depois),
	rotulos: rotulos(def), descricao: `${codigo} - ${(depois || antes || {}).descricao || ''}`,
});

module.exports.index = rota('carregar a listagem', null, async (req, res, def) => {
	res.json(await servico.consulta.listar(def, req.query));
});

module.exports.filtros = rota('carregar a tela', null, async (req, res, def, pode) => {
	await servico.consulta.conferirTabela(def);
	const usos = await servico.consulta.usosDoBanco(def);
	res.json({
		tela: { chave: def.chave, titulo: def.titulo, singular: def.singular, plural: def.plural, novo: def.novo, tabela_log: def.tabelaLog, formulario: servico.catalogo.formulario(def), pode },
		campos: catalogoPublico(servico.catalogo.campos(def, usos)), atalhos: servico.catalogo.ATALHOS(usos),
	});
});

module.exports.referencias = rota('buscar as opções', null, async (req, res, def) => {
	res.json(await servico.consulta.opcoesReferencia(def, req.params.campo, req.query));
});

module.exports.read = rota('carregar o registro', null, async (req, res, def) => {
	const r = await servico.consulta.ler(def, codigoDe(req.params.id));
	if (!r) return res.status(404).json({ message: 'Registro não encontrado.' });
	return res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
});

const gravar = (exige) => rota('gravar', exige, async (req, res, def) => {
	const id = exige === 'alterar' ? codigoDe(req.params.id) : 0;
	const { antes, depois } = await servico.gravacao.gravar(def, id, req.body || {});
	await registrar(req, def, antes ? 'A' : 'I', depois.codigo, antes, depois);
	res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `${depois.codigo} - ${depois.descricao} gravado.` });
});
module.exports.create = gravar('novo');
module.exports.update = gravar('alterar');

module.exports.delete = rota('excluir', 'excluir', async (req, res, def) => {
	const ids = String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0);
	const excluidos = await servico.gravacao.excluir(def, ids.join(','));
	for (const r of excluidos) await registrar(req, def, 'E', r.codigo, r, null);
	res.json({ message: `${excluidos.length} registro(s) excluído(s).`, excluidos: excluidos.map((r) => r.codigo) });
});

/** Colunas da grid (para o grid_preferencia): { colunas(def) } por cadastro. */
module.exports.colunasDe = async (chave) => {
	const def = servico.definicao(chave);
	return servico.catalogo.colunas(def, await servico.consulta.usosDoBanco(def));
};
