const helper = require('../../utils/helper.util');
const capacidadeEquipe = require('../../utils/capacidade_equipe');
const T = require('./projeto_tarefa')._interno;

/*
 * Apoio às visões Quadro (Kanban) e Calendário de Projetos > Tarefas e Minhas tarefas (gestão de projetos, etapa 5,
 * decisões em docs/projetos/gestao_projetos_decisoes.md). Os cartões e os eventos vêm da própria listagem
 * (GET /projeto_tarefa com visao=quadro ou periodo_inicio/periodo_fim); aqui fica só o que ela não traz.
 *   GET /projeto_tarefa/feriados?inicio=AAAA-MM-DD&fim=AAAA-MM-DD   feriados para sombrear no calendário
 */

const MAX_DIAS = 400;

/** GET /projeto_tarefa/feriados — feriados ativos (administrativos) do cadastro, os mesmos do cronograma. */
module.exports.feriados = async function (req, res) {
	if (!await helper.verificarPermissao(T.PERMISSAO.consultar, req.userId)) return T.semPermissao(res, 'consultar', 'Consultar (1045.01)');
	try {
		const inicio = T.dataTexto(req.query.inicio);
		const fim = T.dataTexto(req.query.fim);
		const valida = (d) => d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
		if (!valida(inicio) || !valida(fim) || fim < inicio) return res.status(422).json({ message: 'Informe o período (inicio e fim, AAAA-MM-DD).', erros: ['Período inválido'] });
		if ((Date.parse(fim) - Date.parse(inicio)) / 86400000 > MAX_DIAS) return res.status(422).json({ message: `Período de até ${MAX_DIAS} dias.`, erros: ['Período longo demais'] });
		const lista = await capacidadeEquipe.feriadosDoPeriodo(inicio, fim);
		res.json(lista.map((f) => ({ empresa: Number(f.empresa) || 0, descricao: f.descricao, inicio: f.inicio, fim: f.fim })));
	} catch (erro) {
		console.error('Erro ao ler os feriados do calendário das tarefas:', erro);
		res.status(500).json({ message: 'Erro ao ler os feriados.' });
	}
};
