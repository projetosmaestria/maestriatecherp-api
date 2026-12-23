const helper = require('../../utils/helper.util');
const estoque = require('../../services/sped_contribuicoes/estoque_abertura');
const consulta = require('../../services/sped_contribuicoes/estoque_abertura/consulta');
const filtros = require('./sped_estoque_abertura_filtros');

/*
 * Contábil e Escrita > SPED > Estoque de abertura da CBS (F150): só a parte HTTP. As regras, a gravação e o log ficam em
 * services/sped_contribuicoes/estoque_abertura (docs/sped_contribuicoes/05_estoque_abertura.md). Permissão 383.01 em tudo.
 */

const PERMISSAO = '383.01';
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins &gt; 383 - Sped Fiscal e Sped Pis/Cofins &gt; Marcar Acessar (383.01)';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

const rota = (contexto, executar) => async function (req, res) {
	try {
		if (!await helper.verificarPermissao(PERMISSAO, req.userId)) {
			return void res.status(403).json({ message: `Você não tem permissão para ver e conferir o estoque de abertura da CBS.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`, permissao: PERMISSAO });
		}
		await executar(req, res);
	} catch (erro) {
		if (erro && STATUS_DO_ERRO[erro.tipo]) return void res.status(STATUS_DO_ERRO[erro.tipo]).json({ message: erro.message });
		console.error(`Estoque de abertura da CBS: erro ao ${contexto}:`, erro);
		res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};
const corpo = (req) => req.body || {};
const plural = (q, um, varios) => (q === 1 ? `1 ${um}` : `${q} ${varios}`);

module.exports.index = rota('listar os itens', async (req, res) => res.json(await consulta.listarItens(req, req.query)));
module.exports.filtros = rota('carregar os filtros avançados', async (req, res) => res.json(await filtros.catalogo(req)));
module.exports.opcoes = rota('carregar o estoque de abertura', async (req, res) => res.json(await consulta.opcoes(req, req.query)));
module.exports.show = rota('abrir o item', async (req, res) => res.json(await consulta.lerItem(req, req.params.id)));

module.exports.calcular = rota('calcular o estoque de abertura', async (req, res) => {
	const r = await estoque.calcular(req, corpo(req).filial, corpo(req));
	const mantidos = r.mantidos ? ` ${plural(r.mantidos, 'item conferido foi mantido', 'itens conferidos foram mantidos')}.` : '';
	res.json({ ...r, message: `Cálculo pronto: ${plural(r.resumo.itens, 'item', 'itens')}, ${r.resumo.conferir} para conferir.${mantidos}${r.refazer_devolucoes ? ' As devoluções saíram do cálculo: some de novo.' : ''}` });
});

module.exports.conferir = rota('conferir os itens', async (req, res) => {
	const { filial, codigos, filtros: escolhidos, mudanca } = corpo(req);
	const ids = escolhidos ? await consulta.codigosDosFiltros(req, { ...escolhidos, filial }) : codigos;
	const { alterados } = await estoque.conferirItens(req, filial, ids, mudanca || {});
	res.json({ alterados, message: `${plural(alterados, 'item conferido', 'itens conferidos')}.` });
});

module.exports.devolucoes = rota('somar as devoluções', async (req, res) => {
	const { alterados } = await estoque.somarDevolucoes(req, corpo(req).filial, corpo(req).ate);
	res.json({ alterados, message: alterados ? `Devoluções somadas em ${plural(alterados, 'item', 'itens')}.` : 'Nenhuma devolução nova deste estoque até a data.' });
});

module.exports.fechar = rota('fechar o estoque de abertura', async (req, res) => { await estoque.fechar(req, corpo(req).filial, corpo(req).competencia); res.json({ message: 'Estoque de abertura fechado.' }); });
module.exports.reabrir = rota('reabrir o estoque de abertura', async (req, res) => { await estoque.reabrir(req, corpo(req).filial); res.json({ message: 'Estoque de abertura reaberto.' }); });
