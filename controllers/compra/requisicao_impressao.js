const impressao = require('../../services/estoque/movinterno_impressao');

/*
 * Rotas do programa imprimir_requisicao.exe (impressão das requisições de transferência entre setores no Windows do
 * cliente), autorizadas só pelo token da aplicação (middlewares/verificar_token_api.js), como o agente de etiquetas.
 * A API não gera o PDF: entrega os dados e o programa monta o PDF, marca a requisição e imprime.
 *
 *   POST /impressao/requisicoes/pendentes   { max?, filial? }       dados das requisições ainda não impressas
 *   POST /impressao/requisicoes/dados       { codigo, filial? }      dados de uma requisição (teste e reimpressão, sem marcar)
 *   POST /impressao/requisicoes/marcar      { codigo }               marca DATA_IMPRESSAO (409 se já estava impressa)
 *   POST /impressao/requisicoes/desmarcar   { codigo }               desfaz a marca (impressão falhou)
 *
 * Fluxo do programa: pendentes -> monta o PDF -> marcar (se 409, outro já imprimiu: descarta) -> imprime ->
 * se a impressora falhar, desmarcar (volta para a fila). Regras e colunas: services/estoque/movinterno_impressao.js.
 */

const SEM_COLUNAS = 'O banco desta empresa ainda não tem as colunas DATA_REQUISICAO e DATA_IMPRESSAO da movinterno (scripts_banco/script_movinterno_datas_recebedor.sql).';

function codigoDoCorpo(req) {
	const codigo = Math.floor(Number(req.body && req.body.codigo));
	return codigo > 0 ? codigo : 0;
}

/** POST /impressao/requisicoes/pendentes */
module.exports.pendentes = async function (req, res) {
	try {
		if (!(await impressao.temColunas())) return res.status(422).json({ success: false, message: SEM_COLUNAS });
		const requisicoes = await impressao.pendentes({ max: req.body && req.body.max, filial: req.body && req.body.filial });
		res.json({ success: true, total: requisicoes.length, requisicoes });
	} catch (erro) {
		console.error('Erro ao entregar as requisições pendentes de impressão:', erro);
		res.status(500).json({ success: false, message: 'Não foi possível buscar as requisições pendentes.' });
	}
};

/** POST /impressao/requisicoes/dados */
module.exports.dados = async function (req, res) {
	try {
		const codigo = codigoDoCorpo(req);
		if (!codigo) return res.status(422).json({ success: false, message: 'Informe o código da requisição (codigo).' });
		const requisicao = await impressao.dados(codigo, { filial: req.body && req.body.filial });
		if (!requisicao) return res.status(404).json({ success: false, message: 'Requisição de transferência não encontrada.' });
		res.json({ success: true, requisicao });
	} catch (erro) {
		console.error('Erro ao buscar os dados da requisição para impressão:', erro);
		res.status(500).json({ success: false, message: 'Não foi possível buscar os dados da requisição.' });
	}
};

/** POST /impressao/requisicoes/marcar */
module.exports.marcar = async function (req, res) {
	try {
		const codigo = codigoDoCorpo(req);
		if (!codigo) return res.status(422).json({ success: false, message: 'Informe o código da requisição (codigo).' });
		if (!(await impressao.temColunas())) return res.status(422).json({ success: false, message: SEM_COLUNAS });
		if (!(await impressao.existe(codigo))) return res.status(404).json({ success: false, message: 'Requisição de transferência não encontrada.' });
		if (!(await impressao.marcar(codigo))) return res.status(409).json({ success: false, message: 'Esta requisição já foi impressa.' });
		res.json({ success: true, codigo, marcada: true });
	} catch (erro) {
		console.error('Erro ao marcar a impressão da requisição:', erro);
		res.status(500).json({ success: false, message: 'Não foi possível marcar a impressão.' });
	}
};

/** POST /impressao/requisicoes/desmarcar */
module.exports.desmarcar = async function (req, res) {
	try {
		const codigo = codigoDoCorpo(req);
		if (!codigo) return res.status(422).json({ success: false, message: 'Informe o código da requisição (codigo).' });
		if (!(await impressao.temColunas())) return res.status(422).json({ success: false, message: SEM_COLUNAS });
		if (!(await impressao.existe(codigo))) return res.status(404).json({ success: false, message: 'Requisição de transferência não encontrada.' });
		const desmarcada = await impressao.desmarcar(codigo);
		if (!desmarcada) return res.status(409).json({ success: false, message: `Só dá para desfazer a marca feita nos últimos ${impressao.MINUTOS_PARA_DESMARCAR} minutos.` });
		res.json({ success: true, codigo, desmarcada: true });
	} catch (erro) {
		console.error('Erro ao desmarcar a impressão da requisição:', erro);
		res.status(500).json({ success: false, message: 'Não foi possível desmarcar a impressão.' });
	}
};
