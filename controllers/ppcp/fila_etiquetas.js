const fila = require('../../services/ppcp/fila_etiquetas');

/*
 * Rotas do agente de impressão (agente-impressao), autorizadas só pelo token da aplicação (middlewares/verificar_token_api.js):
 *
 *   POST /impressao/etiquetas/pendentes   { servico, max? }          reserva e devolve as etiquetas pendentes do serviço
 *   POST /impressao/etiquetas/confirmar   { servico, resultados: [{ id, ok, erro? }] }   confirma a impressão
 *
 * O serviço é o nome cadastrado na célula de trabalho (Impressora > tipo API). Cada etiqueta vem com os comandos prontos
 * (ZPL ou ESC/POS, em base64) para o agente só enviar à impressora. Entrega com confirmação: o que não for confirmado
 * em 5 minutos volta para a fila.
 */

const SEM_TABELA = 'O banco desta empresa ainda não tem a fila de etiquetas (scripts_banco/script_fila_etiquetas.sql).';

/** POST /impressao/etiquetas/pendentes */
module.exports.pendentes = async function (req, res) {
	try {
		const servico = fila.nomeDoServico(req.body && req.body.servico);
		if (!servico) return res.status(422).json({ success: false, message: 'Informe o nome do serviço de impressão (letras, números, ponto, sublinhado e hífen, até 50 caracteres).' });
		if (!(await fila.existeTabela())) return res.status(422).json({ success: false, message: SEM_TABELA });
		const { lote, etiquetas } = await fila.reservar(servico, req.body && req.body.max);
		res.json({ success: true, servico, lote, total: etiquetas.length, etiquetas });
	} catch (erro) {
		console.error('Erro ao entregar as etiquetas pendentes ao agente:', erro);
		res.status(500).json({ success: false, message: 'Não foi possível buscar as etiquetas pendentes.' });
	}
};

/** POST /impressao/etiquetas/confirmar */
module.exports.confirmar = async function (req, res) {
	try {
		const servico = fila.nomeDoServico(req.body && req.body.servico);
		if (!servico) return res.status(422).json({ success: false, message: 'Informe o nome do serviço de impressão.' });
		const resultados = req.body && req.body.resultados;
		if (!Array.isArray(resultados) || !resultados.length) return res.status(422).json({ success: false, message: 'Informe os resultados da impressão (resultados: [{ id, ok, erro }]).' });
		if (resultados.length > fila.MAX_LOTE * 4) return res.status(422).json({ success: false, message: 'Resultados demais em uma só chamada.' });
		if (!(await fila.existeTabela())) return res.status(422).json({ success: false, message: SEM_TABELA });
		const r = await fila.confirmar(servico, resultados);
		res.json({ success: true, servico, ...r });
	} catch (erro) {
		console.error('Erro ao confirmar a impressão das etiquetas:', erro);
		res.status(500).json({ success: false, message: 'Não foi possível confirmar a impressão.' });
	}
};
