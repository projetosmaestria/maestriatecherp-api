const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/geral/tipo_veiculo');

/*
 * Venda e Faturamento > Cadastros > Tipos de veículo (TfrmTipoVeiculo / TfrmCadTipoVeiculos do desktop): só a parte
 * HTTP (leitura da requisição, resposta e log). Sem permissão própria, como no desktop: vale o login. As regras ficam
 * em services/geral/tipo_veiculo. A busca do cadastro de veículos usa a mesma listagem (data[].codigo e descricao).
 *
 *   GET    /tipo_veiculos            listagem
 *   GET    /tipo_veiculos/filtros    catálogo do filtro avançado e se o banco tem o valor por km
 *   GET    /tipo_veiculos/:id        tipo completo (com os veículos que o usam)
 *   POST   /tipo_veiculos            novo
 *   PUT    /tipo_veiculos/:id        alterar
 *   DELETE /tipo_veiculos/:ids       excluir, tudo ou nada
 */

const LOG = { tabela: 'cad_tipoveiculo', entidade: 'Tipo de veículo', rotulos: { descricao: 'Descrição', valor_km: 'Valor por km', ativo: 'Ativo' } };
const SEM_TABELA = 'Este banco ainda não tem o cadastro de tipos de veículo. Atualize o MaestriaTech desktop e abra a tela de novo.';

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (/cad_tipoveiculo/.test(String(erro && erro.message)) && /doesn't exist/.test(String(erro && erro.message))) return res.status(422).json({ message: SEM_TABELA, erros: [SEM_TABELA] });
	console.error(`Tipos de veículo: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const moeda = (v) => `R$ ${(Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const paraLog = (r) => (r ? {
	descricao: r.descricao, ...(r.tem_valor_km ? { valor_km: moeda(r.valor_km) } : {}), ...(r.tem_ativo ? { ativo: r.ativo === 'N' ? 'Não' : 'Sim' } : {}),
} : null);

module.exports.index = async function (req, res) {
	try {
		const catalogo = servico.catalogo.colunas(await servico.estrutura());
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os tipos de veículo');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const est = await servico.estrutura();
		res.json({ campos: catalogoPublico(servico.catalogo.campos(est)), atalhos: servico.catalogo.ATALHOS.filter((a) => (est.valorKm || !/km/i.test(a.nome)) && (est.ativo || a.nome !== 'Inativos')), valor_km: est.valorKm, ativo: est.ativo });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.read = async function (req, res) {
	try {
		const r = await servico.ler(codigoDe(req.params.id));
		if (!r) return res.status(404).json({ message: 'Tipo de veículo não encontrado.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar o tipo de veículo');
	}
};

async function gravar(req, res, id) {
	try {
		const { antes, depois } = await servico.gravar(id, req.body || {});
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.codigo} - ${depois.descricao}` });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Tipo de veículo ${depois.codigo} - ${depois.descricao} gravado.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar o tipo de veículo');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.delete = async function (req, res) {
	try {
		const excluidos = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0));
		for (const r of excluidos) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: `${r.codigo} - ${r.descricao}` });
		res.json({ message: `${excluidos.length} tipo(s) de veículo excluído(s).`, excluidos: excluidos.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir os tipos de veículo');
	}
};
