const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const cadastros = require('./cadastros');
const turmas = require('./cadastros/turmas');
const notas = require('../../services/pedagogia/notas');
const pauta = require('./pauta_acoes');

/*
 * Pedagogia > Turmas > Avaliações: o que não é o cadastro em si (controllers/pedagogia/cadastros/avaliacoes.js).
 *   GET /avaliacao/alunos?turma=&disciplina=&avaliacao=   alunos para lançar as notas, com a soma dos pesos (1061.01)
 *   GET /avaliacao/turma/:turma/notas?disciplina=         notas da turma (relatório "Notas da turma"; 1061.05)
 * Turma de empresa não liberada ao usuário responde 404.
 */

const PED = () => bancoEmpresa.banco('pedagogico');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => principal.query(sql, { type: QueryTypes.SELECT, replacements });
const ctx = () => ({ consultar, PED: PED(), PRI: PRI(), PUB: PUB() });
const def = cadastros.DEFINICOES.avaliacoes;
const { ErroPauta, falha } = pauta;

/**
 * GET /avaliacao/alunos?turma=&disciplina=&avaliacao= — o que o formulário precisa ao escolher a turma e a disciplina:
 * os alunos (ativos e os que têm nota na avaliação), as avaliações da disciplina na turma com a soma dos pesos e os
 * mínimos do curso.
 */
async function alunos(req, res) {
	try {
		const c = ctx();
		await def.preparar(c);
		const turma = await def.turmaLiberada(consultar, c.PED, req, parseInt(req.query.turma, 10) || 0);
		if (!turma) throw new ErroPauta(404, 'Turma não encontrada nas empresas liberadas para você.');
		const disciplina = parseInt(req.query.disciplina, 10) || 0;
		const avaliacao = parseInt(req.query.avaliacao, 10) || 0;
		const lista = await def.alunosDaAvaliacao(c, turma.codigo, avaliacao);
		const outras = disciplina ? await consultar(`SELECT a.ID_AVALIACAO codigo, a.LIG_ID_TIPOAVALIACAO tipo, IFNULL(TRIM(st.DESCRICAO), '') nome_tipo, a.PESO peso
			FROM ${c.PED}.avaliacoes a LEFT JOIN ${c.PUB}.cad_status st ON st.CODIGO = a.LIG_ID_TIPOAVALIACAO
			WHERE a.LIG_ID_TURMA = :turma AND a.LIG_ID_DISCIPLINA = :disciplina ORDER BY a.ID_AVALIACAO`, { turma: turma.codigo, disciplina }) : [];
		const soma = outras.filter((o) => Number(o.codigo) !== avaliacao).reduce((s, o) => s + Number(o.peso || 0), 0);
		res.json({
			turma: { codigo: Number(turma.codigo), descricao: turma.descricao, curso: Number(turma.curso) || 0 },
			alunos: lista.map((a) => ({
				contrato: Number(a.contrato), aluno: Number(a.aluno) || 0, nome: a.nome, status_contrato: a.status_contrato, cor_status: Number(a.cor_status) || 0,
				situacao_na_turma: a.situacao_na_turma, nota: a.nota === null ? null : Number(a.nota),
			})),
			avaliacoes: outras.map((o) => ({ codigo: Number(o.codigo), tipo: Number(o.tipo), nome_tipo: o.nome_tipo, peso: Number(o.peso) })),
			soma_outros: Math.round(soma * 100) / 100,
			disponivel: Math.max(Math.round((10 - soma) * 100) / 100, 0),
			minimos: disciplina ? await notas.minimos(consultar, c.PED, turma.codigo, disciplina) : { media: 0, frequencia: 0 },
		});
	} catch (erro) {
		falha(res, erro, 'Erro ao consultar os alunos da turma');
	}
}

/**
 * GET /avaliacao/turma/:turma/notas?disciplina= — notas da turma: por disciplina (a informada ou todas com avaliação),
 * as avaliações e cada aluno com as notas, a média, a frequência e a situação.
 */
async function notasDaTurma(req, res) {
	try {
		const c = ctx();
		await def.preparar(c);
		const turma = await def.turmaLiberada(consultar, c.PED, req, parseInt(req.params.turma, 10) || 0);
		if (!turma) throw new ErroPauta(404, 'Turma não encontrada nas empresas liberadas para você.');
		const pedida = parseInt(req.query.disciplina, 10) || 0;
		const disciplinas = await consultar(`SELECT DISTINCT a.LIG_ID_DISCIPLINA codigo, IFNULL(d.DESCRICAO, '') descricao
			FROM ${c.PED}.avaliacoes a LEFT JOIN ${c.PED}.disciplina d ON d.ID_DISCIPLINA = a.LIG_ID_DISCIPLINA
			WHERE a.LIG_ID_TURMA = :turma ${pedida ? 'AND a.LIG_ID_DISCIPLINA = :pedida' : ''} ORDER BY d.DESCRICAO`, { turma: turma.codigo, pedida });
		if (!disciplinas.length) throw new ErroPauta(404, pedida ? 'Esta disciplina ainda não tem avaliação lançada nesta turma.' : 'Esta turma ainda não tem avaliação lançada.');
		const empresa = turmas.EMPRESA(c.PED, 't');
		const [cab] = await consultar(`SELECT t.DESCRICAO nome, IFNULL(cu.DESCRICAO, '') curso, DATE_FORMAT(NULLIF(t.DATA_INICIO, '0000-00-00'), '%Y-%m-%d') inicio,
			DATE_FORMAT(NULLIF(t.DATA_TERMINO, '0000-00-00'), '%Y-%m-%d') termino, ${empresa} empresa
			FROM ${c.PED}.turma t LEFT JOIN ${c.PED}.curso cu ON cu.ID_CURSO = t.LIG_ID_CURSO WHERE t.ID_TURMA = :turma`, { turma: turma.codigo });
		const blocos = [];
		for (const d of disciplinas) {
			blocos.push({ disciplina: Number(d.codigo), nome_disciplina: d.descricao, ...(await notas.daTurma(c, turma.codigo, Number(d.codigo))) });
		}
		res.json({ turma: { codigo: Number(turma.codigo), ...cab, empresa: Number(cab && cab.empresa) || 0 }, disciplinas: blocos, situacoes: notas.SITUACOES });
	} catch (erro) {
		falha(res, erro, 'Erro ao consultar as notas da turma');
	}
}

module.exports = { alunos, notasDaTurma };
