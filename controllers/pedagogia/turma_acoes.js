const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const cadastros = require('./cadastros');
const prePauta = require('../../services/pedagogia/pre_pauta');

/*
 * Ações da turma (menu de contexto da consulta de turmas do desktop, u_consultaturma.pas, e decisões de 20/12/2026):
 *   GET    /turma/:id/aulas                pré-pautas e pautas da turma (aulas previstas e lançadas)
 *   POST   /turma/:id/recalcular           gera de novo as pré-pautas automáticas (434.06)
 *   POST   /turma/:id/justificar           aula sem aula = feriado só da turma (período e motivo) + recalcula (434.06)
 *   POST   /turma/:id/pre_pauta            pré-pauta manual (aula a mais: data, hora, tempo, disciplina, professor) (434.10)
 *   GET    /turma/:id/alunos               alunos da turma (ativos, removidos e transferidos)
 *   GET    /turma/:id/contratos            contratos do curso da turma que ainda não estão nela (busca)
 *   POST   /turma/:id/alunos               adiciona um contrato (434.07): capacidade cheia pede confirmação (409)
 *   DELETE /turma/:id/alunos/:contrato     remove o aluno com justificativa e data (434.07)
 *   PUT    /turma/:id/professor_sala       troca professor e/ou sala dos horários e das pré-pautas não lançadas (434.09)
 *   POST   /turma/:id/copia                cria uma turma a partir desta, com a data de início informada (434.08)
 *   POST   /turma/conflitos                avisos de sala/professor ocupados por outra turma (antes de gravar)
 * A turma de empresa não liberada ao usuário responde 404. Toda mudança fica no histórico da turma (auditoria).
 */

const PED = () => bancoEmpresa.banco('pedagogico');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, transaction });
const def = cadastros.DEFINICOES.turmas;
const ctx = () => ({ consultar, executar, PED: PED(), PRI: PRI(), PUB: PUB() });
const LOG = { tabela: 'turma', entidade: 'Turma', rotulos: def.rotulos };

const dataValida = (t) => /^\d{4}-\d{2}-\d{2}$/.test(String(t || '')) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`));
const horaValida = (t) => /^\d{1,2}:\d{2}$/.test(String(t || '')) && Number(t.split(':')[0]) < 24 && Number(t.split(':')[1]) < 60;
const dataBr = (t) => (t ? String(t).slice(0, 10).split('-').reverse().join('/') : '');
const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;

function falha(res, erro, mensagem) {
	const codigo = erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
	if (['ER_BAD_DB_ERROR', 'ER_NO_SUCH_TABLE'].includes(codigo)) return res.status(503).json({ message: cadastros.SEM_BANCO });
	if (erro && erro.status === 422) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`${mensagem}:`, erro);
	return res.status(500).json({ message: `${mensagem}.` });
}

/** Turma pelo código, respeitando as empresas liberadas (null = 404). */
async function turmaDa(req, codigo, transaction) {
	await def.preparar(ctx());
	const restricao = await filiais.condicao(req, def.EMPRESA(PED()));
	const [t] = await consultar(`SELECT ${def.select(ctx())} FROM ${PED()}.turma t ${def.joins(ctx())} WHERE t.ID_TURMA = :codigo ${restricao}`, { codigo }, transaction);
	if (!t) return null;
	await def.detalhar(t, ctx());
	return t;
}
const naoEncontrada = (res) => res.status(404).json({ message: 'Turma não encontrada.' });
const gerar = (codigo, t) => prePauta.gerar({ banco: principal, transaction: t, PED: PED(), turma: codigo, empresaSql: def.EMPRESA(PED()) });

/** GET /turma/:id/aulas — aulas da turma (pré-pautas e pautas), com o andamento por disciplina. */
async function aulas(req, res) {
	try {
		const turma = await turmaDa(req, codigoDe(req.params.id));
		if (!turma) return naoEncontrada(res);
		const lista = await consultar(`SELECT p.ID_PAUTA codigo, DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d') data, TIME_FORMAT(p.AULA_HORA, '%H:%i') hora,
			TIME_FORMAT(p.AULA_TEMPO, '%H:%i') tempo, ROUND(TIME_TO_SEC(p.AULA_TEMPO) / 60) minutos,
			p.LIG_ID_DISCIPLINA disciplina, IFNULL(d.DESCRICAO, '') nome_disciplina, p.LIG_ID_PROFESSOR professor, IFNULL(v.NOME, '') nome_professor,
			IF(p.SITUACAO_PAUTA = 'True', 'S', 'N') lancada, p.PRE_PAUTA_MANUAL manual,
			EXISTS (SELECT 1 FROM ${PED()}.pauta_aula pa WHERE pa.LIG_ID_PAUTA = p.ID_PAUTA) com_chamada
			FROM ${PED()}.pauta p
			LEFT JOIN ${PED()}.disciplina d ON d.ID_DISCIPLINA = p.LIG_ID_DISCIPLINA
			LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = p.LIG_ID_PROFESSOR
			WHERE p.LIG_ID_TURMA = :codigo ORDER BY p.AULA_DATA, p.AULA_HORA, p.ID_PAUTA`, { codigo: turma.codigo });
		const feriados = await consultar(`SELECT ID_FERIADO codigo, DESCRICAO descricao, DATE_FORMAT(PERIODO_INICIAL, '%Y-%m-%d') inicio, DATE_FORMAT(PERIODO_FINAL, '%Y-%m-%d') fim
			FROM ${PED()}.feriado WHERE TURMA_ID = :codigo AND SITUACAO = 'True' ORDER BY PERIODO_INICIAL`, { codigo: turma.codigo });
		res.json({ aulas: lista.map((a) => ({ ...a, com_chamada: Number(a.com_chamada) === 1 ? 'S' : 'N', minutos: Number(a.minutos) || 0 })), feriados });
	} catch (erro) {
		falha(res, erro, 'Erro ao consultar as aulas da turma');
	}
}

/** POST /turma/:id/recalcular — gera de novo as pré-pautas automáticas (as lançadas, com chamada e manuais ficam). */
async function recalcular(req, res) {
	try {
		const turma = await turmaDa(req, codigoDe(req.params.id));
		if (!turma) return naoEncontrada(res);
		const resultado = await principal.transaction((t) => gerar(turma.codigo, t));
		await auditoria.registrar(req, {
			...LOG, registroId: turma.codigo, acao: 'A', descricao: `${turma.descricao}: pré-pauta recalculada`,
			antes: { data_termino: dataBr(turma.data_termino) }, depois: { data_termino: dataBr(resultado.termino) },
		});
		res.json({ message: `Pré-pauta recalculada: ${resultado.geradas} aula(s) prevista(s)${resultado.mantidas ? `, ${resultado.mantidas} mantida(s)` : ''}.`, ...resultado });
	} catch (erro) {
		falha(res, erro, 'Erro ao recalcular a pré-pauta. Nada foi alterado');
	}
}

/** POST /turma/:id/justificar — { inicio, fim, descricao }: período sem aula só desta turma (feriado da turma) e recalcula. */
async function justificar(req, res) {
	try {
		const turma = await turmaDa(req, codigoDe(req.params.id));
		if (!turma) return naoEncontrada(res);
		const b = req.body || {};
		const inicio = String(b.inicio || '').slice(0, 10);
		const fim = String(b.fim || b.inicio || '').slice(0, 10);
		const descricao = String(b.descricao || '').trim();
		const problemas = [];
		if (!dataValida(inicio)) problemas.push('Informe a data (ou o início do período) sem aula');
		if (!dataValida(fim)) problemas.push('O fim do período é inválido');
		else if (dataValida(inicio) && fim < inicio) problemas.push('O fim do período deve ser igual ou depois do início');
		if (!descricao) problemas.push('Informe o motivo (justificativa)');
		else if (descricao.length > 100) problemas.push('O motivo deve ter até 100 caracteres');
		if (!turma.empresa) problemas.push('A turma não tem empresa: altere a turma e escolha a empresa');
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
		const [lancada] = await consultar(`SELECT COUNT(*) qtd FROM ${PED()}.pauta p WHERE p.LIG_ID_TURMA = :turma AND p.AULA_DATA BETWEEN :inicio AND :fim
			AND (p.SITUACAO_PAUTA = 'True' OR EXISTS (SELECT 1 FROM ${PED()}.pauta_aula pa WHERE pa.LIG_ID_PAUTA = p.ID_PAUTA))`, { turma: turma.codigo, inicio, fim });
		if (Number(lancada.qtd)) {
			return res.status(409).json({ message: `O período tem ${lancada.qtd} aula(s) já lançada(s) ou com chamada: estorne o lançamento na pauta antes de justificar.` });
		}
		const resultado = await principal.transaction(async (t) => {
			await executar(`INSERT INTO ${PED()}.feriado (LIG_ID_EMPRESA, DESCRICAO, TIPO_PEDAGOGICO, TIPO_ADMINISTRATIVO, PERIODO_INICIAL, PERIODO_FINAL, REPLICAR_PERFIL, SITUACAO, DATA_CADASTRO, TURMA_ID)
				VALUES (:empresa, :descricao, 'True', 'False', :inicio, :fim, 'False', 'True', CURDATE(), :turma)`, { empresa: turma.empresa, descricao, inicio, fim, turma: turma.codigo }, t);
			return gerar(turma.codigo, t);
		});
		const periodo = inicio === fim ? dataBr(inicio) : `${dataBr(inicio)} a ${dataBr(fim)}`;
		await auditoria.registrar(req, {
			...LOG, registroId: turma.codigo, acao: 'A', descricao: `${turma.descricao}: aula justificada (${periodo})`,
			antes: { justificativa: '' }, depois: { justificativa: `${periodo}: ${descricao}` }, rotulos: { justificativa: 'Aula justificada' },
		});
		res.json({ message: `Período sem aula gravado (${periodo}) e pré-pauta recalculada.`, ...resultado });
	} catch (erro) {
		falha(res, erro, 'Erro ao justificar a aula. Nada foi gravado');
	}
}

/** POST /turma/:id/pre_pauta — { data, hora, tempo, disciplina, professor }: aula a mais (pré-pauta manual). */
async function prePautaManual(req, res) {
	try {
		const turma = await turmaDa(req, codigoDe(req.params.id));
		if (!turma) return naoEncontrada(res);
		const b = req.body || {};
		const problemas = [];
		const data = String(b.data || '').slice(0, 10);
		const hora = String(b.hora || '').slice(0, 5);
		const tempo = String(b.tempo || '').slice(0, 5);
		const disciplina = parseInt(b.disciplina, 10) || 0;
		const professor = parseInt(b.professor, 10) || 0;
		if (!dataValida(data)) problemas.push('Informe a data da aula');
		if (!horaValida(hora)) problemas.push('Informe a hora da aula (horas:minutos)');
		if (!horaValida(tempo) || prePauta.minutos(tempo) <= 0) problemas.push('Informe a duração da aula (horas:minutos), maior que zero');
		if (!disciplina) problemas.push('Escolha a disciplina');
		else {
			const [d] = await consultar(`SELECT 1 ok FROM ${PED()}.curso_disciplina WHERE LIG_ID_CURSO = :curso AND LIG_ID_DISCIPLINA = :d LIMIT 1`, { curso: turma.curso, d: disciplina });
			if (!d) problemas.push('A disciplina escolhida não é do curso da turma');
		}
		if (!professor) problemas.push('Escolha o professor');
		else {
			const [p] = await consultar(`SELECT 1 ok FROM ${PUB()}.cad_vend WHERE CODIGO = :p`, { p: professor });
			if (!p) problemas.push(`O professor ${professor} não existe`);
		}
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
		const [, info] = await executar(`INSERT INTO ${PED()}.pauta (LIG_ID_PROFESSOR, LIG_ID_TURMA, LIG_ID_DISCIPLINA, AULA_DATA, AULA_TEMPO, HORA_CADASTRO, DATA_CADASTRO, AULA_HORA, PRE_PAUTA_MANUAL)
			VALUES (:professor, :turma, :disciplina, :data, :tempo, CURTIME(), CURDATE(), :hora, 'S')`,
		{ professor, turma: turma.codigo, disciplina, data, tempo: `${tempo}:00`, hora: `${hora}:00` });
		// O término acompanha a última aula
		await executar(`UPDATE ${PED()}.turma SET DATA_TERMINO = :data WHERE ID_TURMA = :turma AND (DATA_TERMINO IS NULL OR DATA_TERMINO = '0000-00-00' OR DATA_TERMINO < :data)`, { turma: turma.codigo, data });
		await auditoria.registrar(req, {
			...LOG, registroId: turma.codigo, acao: 'A', descricao: `${turma.descricao}: pré-pauta manual`,
			antes: { pre_pauta: '' }, depois: { pre_pauta: `${dataBr(data)} ${hora} (${tempo}), disciplina ${disciplina}, professor ${professor}` }, rotulos: { pre_pauta: 'Pré-pauta manual' },
		});
		res.json({ message: 'Pré-pauta incluída.', codigo: info && info.insertId });
	} catch (erro) {
		falha(res, erro, 'Erro ao incluir a pré-pauta. Nada foi gravado');
	}
}

/* ---------- alunos ---------- */

const SITUACAO_ALUNO = (ct) => `CASE WHEN ${ct}.SITUACAO = 'True' THEN 'ATIVO' WHEN ${ct}.LIG_ID_TURMA_DESTINO IS NOT NULL AND ${ct}.LIG_ID_TURMA_DESTINO <> 0 THEN 'TRANSFERIDO' ELSE 'REMOVIDO' END`;

/** GET /turma/:id/alunos — alunos da turma com a situação na turma (ativo, removido, transferido) e o status do contrato. */
async function alunos(req, res) {
	try {
		const turma = await turmaDa(req, codigoDe(req.params.id));
		if (!turma) return naoEncontrada(res);
		const lista = await consultar(`SELECT ct.ID_CONTROLE codigo, ct.LIG_ID_CONTRATO contrato, o.CLIENTE cliente, IFNULL(c.NOME, '') nome,
			IFNULL(c.CELULAR, '') celular, IFNULL(c.EMAIL, '') email,
			IFNULL(TRIM(st.DESCRICAO), '') status, IFNULL(st.COR, 0) cor_status, IF(st.CONTAR_ALUNO_TURMA = 'True', 'S', 'N') conta_na_turma,
			${SITUACAO_ALUNO('ct')} situacao, IFNULL(ct.OBS, '') obs,
			DATE_FORMAT(NULLIF(ct.DATA_CADASTRO, '0000-00-00'), '%Y-%m-%d') data_entrada,
			DATE_FORMAT(NULLIF(ct.DATA_TRANSFERENCIA, '0000-00-00'), '%Y-%m-%d') data_saida,
			ct.LIG_ID_TURMA_DESTINO turma_destino, IFNULL(td.DESCRICAO, '') nome_turma_destino
			FROM ${PED()}.contrato_turma ct
			LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = ct.LIG_ID_CONTRATO
			LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE
			LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = o.STATUS
			LEFT JOIN ${PED()}.turma td ON td.ID_TURMA = ct.LIG_ID_TURMA_DESTINO
			WHERE ct.LIG_ID_TURMA_ORIGEM = :codigo
			ORDER BY ct.SITUACAO = 'True' DESC, c.NOME`, { codigo: turma.codigo });
		res.json({ capacidade: turma.capacidade, ativos: lista.filter((a) => a.situacao === 'ATIVO').length, alunos: lista });
	} catch (erro) {
		falha(res, erro, 'Erro ao consultar os alunos da turma');
	}
}

/** GET /turma/:id/contratos?texto= — contratos do curso da turma que não estão nela (ativos ou removidos podem voltar pela inclusão). */
async function contratos(req, res) {
	try {
		const turma = await turmaDa(req, codigoDe(req.params.id));
		if (!turma) return naoEncontrada(res);
		const texto = String(req.query.texto || '').trim();
		const repl = { curso: turma.curso, turma: turma.codigo };
		let filtro = '';
		if (texto) {
			repl.texto = `%${texto}%`;
			filtro = `AND (c.NOME LIKE :texto OR c.CPF LIKE :texto ${/^\d+$/.test(texto) ? 'OR o.CODIGO = :numero' : ''})`;
			repl.numero = Number(texto) || 0;
		}
		const lista = await consultar(`SELECT o.CODIGO contrato, o.CLIENTE cliente, IFNULL(c.NOME, '') nome, IFNULL(c.CPF, '') documento,
			IFNULL(TRIM(st.DESCRICAO), '') status, DATE_FORMAT(NULLIF(o.DATA_CADASTRO, '0000-00-00'), '%Y-%m-%d') data_cadastro,
			(SELECT ${SITUACAO_ALUNO('x')} FROM ${PED()}.contrato_turma x WHERE x.LIG_ID_CONTRATO = o.CODIGO AND x.LIG_ID_TURMA_ORIGEM = :turma ORDER BY x.ID_CONTROLE DESC LIMIT 1) situacao_na_turma
			FROM ${PRI()}.cad_orca o
			LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE
			LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = o.STATUS
			WHERE o.LIG_ID_CURSO = :curso
			  AND NOT EXISTS (SELECT 1 FROM ${PED()}.contrato_turma y WHERE y.LIG_ID_CONTRATO = o.CODIGO AND y.LIG_ID_TURMA_ORIGEM = :turma AND y.SITUACAO = 'True')
			  ${filtro}
			ORDER BY ${texto ? 'c.NOME' : 'o.CODIGO DESC'} LIMIT 50`, repl);
		res.json({ total: lista.length, data: lista });
	} catch (erro) {
		falha(res, erro, 'Erro ao buscar os contratos do curso');
	}
}

/** POST /turma/:id/alunos — { contrato, confirmar }: adiciona o contrato (ou reativa o aluno removido). */
async function adicionarAluno(req, res) {
	try {
		const turma = await turmaDa(req, codigoDe(req.params.id));
		if (!turma) return naoEncontrada(res);
		const contrato = parseInt((req.body || {}).contrato, 10) || 0;
		if (!contrato) return res.status(422).json({ message: 'Escolha o contrato do aluno', erros: ['Escolha o contrato do aluno'] });
		if (turma.permitir_matricula === 'N') {
			return res.status(422).json({ message: 'A turma não permite matrículas (campo "Permitir matrículas" = Não). Altere a turma para incluir alunos.' });
		}
		const [c] = await consultar(`SELECT o.CODIGO, o.LIG_ID_CURSO curso, IFNULL(cl.NOME, '') nome FROM ${PRI()}.cad_orca o
			LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = o.CLIENTE WHERE o.CODIGO = :contrato`, { contrato });
		if (!c) return res.status(422).json({ message: `O contrato ${contrato} não existe` });
		if (Number(c.curso) !== Number(turma.curso)) return res.status(422).json({ message: 'O contrato é de outro curso: escolha um aluno do mesmo curso da turma.' });

		const vinculos = await consultar(`SELECT ID_CONTROLE id, SITUACAO situacao, LIG_ID_TURMA_DESTINO destino FROM ${PED()}.contrato_turma
			WHERE LIG_ID_CONTRATO = :contrato AND LIG_ID_TURMA_ORIGEM = :turma ORDER BY ID_CONTROLE DESC`, { contrato, turma: turma.codigo });
		if (vinculos.some((v) => v.situacao === 'True')) return res.status(409).json({ message: `${c.nome || 'O aluno'} já está nesta turma.` });
		if (turma.capacidade > 0) {
			const [{ qtd }] = await consultar(`SELECT COUNT(*) qtd FROM ${PED()}.contrato_turma WHERE LIG_ID_TURMA_ORIGEM = :turma AND SITUACAO = 'True'`, { turma: turma.codigo });
			if (Number(qtd) >= turma.capacidade && !(req.body || {}).confirmar) {
				return res.status(409).json({ precisa_confirmar: true, message: `A turma está com a capacidade completa (${qtd} de ${turma.capacidade} alunos). Deseja incluir mesmo assim?` });
			}
		}
		// Removido (não transferido) volta; transferido entra de novo como uma linha nova
		const removido = vinculos.find((v) => v.situacao !== 'True' && !Number(v.destino));
		if (removido) {
			await executar(`UPDATE ${PED()}.contrato_turma SET SITUACAO = 'True', DATA_TRANSFERENCIA = NULL WHERE ID_CONTROLE = :id`, { id: removido.id });
		} else {
			await executar(`INSERT INTO ${PED()}.contrato_turma (LIG_ID_CONTRATO, LIG_ID_TURMA_ORIGEM, SITUACAO, DATA_CADASTRO) VALUES (:contrato, :turma, 'True', CURDATE())`, { contrato, turma: turma.codigo });
		}
		await auditoria.registrar(req, {
			...LOG, registroId: turma.codigo, acao: 'A', descricao: `${turma.descricao}: aluno ${removido ? 'reincluído' : 'incluído'}`,
			antes: { aluno: '' }, depois: { aluno: `${removido ? 'Reincluído' : 'Incluído'}: contrato ${contrato} - ${c.nome}` }, rotulos: { aluno: 'Alunos' },
		});
		res.json({ message: `${c.nome || 'Aluno'} ${removido ? 'reincluído' : 'incluído'} na turma.` });
	} catch (erro) {
		falha(res, erro, 'Erro ao incluir o aluno. Nada foi gravado');
	}
}

/** DELETE /turma/:id/alunos/:contrato — { justificativa, data }: tira o aluno da turma (fica como removido). */
async function removerAluno(req, res) {
	try {
		const turma = await turmaDa(req, codigoDe(req.params.id));
		if (!turma) return naoEncontrada(res);
		const contrato = parseInt(req.params.contrato, 10) || 0;
		const b = req.body || {};
		const justificativa = String(b.justificativa || '').trim();
		const data = String(b.data || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
		const problemas = [];
		if (!justificativa) problemas.push('Informe a justificativa da remoção');
		else if (justificativa.length > 5000) problemas.push('A justificativa deve ter até 5.000 caracteres');
		if (!dataValida(data)) problemas.push('A data da remoção é inválida');
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
		const [vinculo] = await consultar(`SELECT ct.ID_CONTROLE id, IFNULL(c.NOME, '') nome FROM ${PED()}.contrato_turma ct
			LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = ct.LIG_ID_CONTRATO LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE
			WHERE ct.LIG_ID_CONTRATO = :contrato AND ct.LIG_ID_TURMA_ORIGEM = :turma AND ct.SITUACAO = 'True' LIMIT 1`, { contrato, turma: turma.codigo });
		if (!vinculo) return res.status(404).json({ message: 'O aluno não está ativo nesta turma.' });
		await executar(`UPDATE ${PED()}.contrato_turma SET SITUACAO = 'False', OBS = :obs, DATA_TRANSFERENCIA = :data WHERE ID_CONTROLE = :id`, { id: vinculo.id, obs: justificativa, data });
		await auditoria.registrar(req, {
			...LOG, registroId: turma.codigo, acao: 'A', descricao: `${turma.descricao}: aluno removido`,
			antes: { aluno: `Contrato ${contrato} - ${vinculo.nome}` }, depois: { aluno: `Removido em ${dataBr(data)}: ${justificativa}` }, rotulos: { aluno: 'Alunos' },
		});
		res.json({ message: `${vinculo.nome || 'Aluno'} removido da turma.` });
	} catch (erro) {
		falha(res, erro, 'Erro ao remover o aluno. Nada foi alterado');
	}
}

/* ---------- professor e sala ---------- */

/**
 * PUT /turma/:id/professor_sala — { trocas: [{ horario, professor, sala }], a_partir_de }: troca nos horários e nas
 * pré-pautas ainda não lançadas (sem chamada) daquele horário, a partir da data (padrão: todas as não lançadas).
 */
async function trocarProfessorSala(req, res) {
	try {
		const turma = await turmaDa(req, codigoDe(req.params.id));
		if (!turma) return naoEncontrada(res);
		const b = req.body || {};
		const aPartir = b.a_partir_de ? String(b.a_partir_de).slice(0, 10) : null;
		const trocas = Array.isArray(b.trocas) ? b.trocas : [];
		const problemas = [];
		if (aPartir && !dataValida(aPartir)) problemas.push('A data "a partir de" é inválida');
		if (!trocas.length) problemas.push('Escolha ao menos um horário para trocar o professor ou a sala');
		const mudancas = [];
		for (const [i, tr] of trocas.entries()) {
			const h = turma.horarios.find((x) => Number(x.codigo) === Number(tr && tr.horario));
			if (!h) { problemas.push(`Troca ${i + 1}: o horário não é desta turma`); continue; }
			const professor = parseInt(tr.professor, 10) || h.professor;
			const sala = parseInt(tr.sala, 10) || h.sala;
			if (professor !== Number(h.professor)) {
				const [p] = await consultar(`SELECT NOME nome FROM ${PUB()}.cad_vend WHERE CODIGO = :p`, { p: professor });
				if (!p) problemas.push(`Troca ${i + 1}: o professor ${professor} não existe`);
			}
			if (sala !== Number(h.sala)) {
				const [s] = await consultar(`SELECT LIG_ID_EMPRESA empresa, DESCRICAO nome FROM ${PED()}.sala WHERE ID_SALA = :s`, { s: sala });
				if (!s) problemas.push(`Troca ${i + 1}: a sala ${sala} não existe`);
				else if (turma.empresa && Number(s.empresa) !== Number(turma.empresa)) problemas.push(`Troca ${i + 1}: a sala ${s.nome} é de outra empresa`);
			}
			if (professor !== Number(h.professor) || sala !== Number(h.sala)) mudancas.push({ h, professor, sala });
		}
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
		if (!mudancas.length) return res.status(422).json({ message: 'Nada mudou: escolha outro professor ou outra sala' });

		let pautas = 0;
		await principal.transaction(async (t) => {
			for (const m of mudancas) {
				await executar(`UPDATE ${PED()}.turma_horario SET LIG_ID_PROFESSOR = :professor, LIG_ID_SALA = :sala WHERE ID_CONTROLE = :id`, { professor: m.professor, sala: m.sala, id: m.h.codigo }, t);
				if (m.professor !== Number(m.h.professor)) {
					// Pré-pautas do horário (mesmo dia da semana, dentro da faixa de horas), ainda não lançadas e sem chamada
					const [, info] = await executar(`UPDATE ${PED()}.pauta p SET p.LIG_ID_PROFESSOR = :professor
						WHERE p.LIG_ID_TURMA = :turma AND p.LIG_ID_PROFESSOR = :anterior AND p.SITUACAO_PAUTA <> 'True'
						  AND NOT EXISTS (SELECT 1 FROM ${PED()}.pauta_aula pa WHERE pa.LIG_ID_PAUTA = p.ID_PAUTA)
						  AND DAYOFWEEK(p.AULA_DATA) = :dia AND p.AULA_HORA >= :inicio AND p.AULA_HORA < :fim
						  ${aPartir ? 'AND p.AULA_DATA >= :a_partir' : ''}`,
					{ professor: m.professor, turma: turma.codigo, anterior: m.h.professor, dia: prePauta.DIAS.indexOf(m.h.dia) + 1, inicio: `${m.h.inicio}:00`, fim: `${m.h.fim}:00`, a_partir: aPartir }, t);
					pautas += (info && (info.affectedRows ?? info)) || 0;
				}
			}
		});
		const nomes = await consultar(`SELECT h.ID_CONTROLE codigo, IFNULL(v.NOME, '') professor, IFNULL(s.DESCRICAO, '') sala FROM ${PED()}.turma_horario h
			LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = h.LIG_ID_PROFESSOR LEFT JOIN ${PED()}.sala s ON s.ID_SALA = h.LIG_ID_SALA
			WHERE h.ID_CONTROLE IN (:ids)`, { ids: mudancas.map((m) => m.h.codigo) });
		const texto = (m, depois) => {
			const n = nomes.find((x) => Number(x.codigo) === Number(m.h.codigo)) || {};
			return `${def.ROTULO_DIA[m.h.dia]} ${m.h.inicio}–${m.h.fim}: ${depois ? n.professor : m.h.nome_professor}, ${depois ? n.sala : m.h.nome_sala}`;
		};
		await auditoria.registrar(req, {
			...LOG, registroId: turma.codigo, acao: 'A', descricao: `${turma.descricao}: troca de professor/sala`,
			antes: { troca: mudancas.map((m) => texto(m, false)).join('; ') },
			depois: { troca: `${mudancas.map((m) => texto(m, true)).join('; ')}${aPartir ? ` (a partir de ${dataBr(aPartir)})` : ''}` },
			rotulos: { troca: 'Professor/sala dos horários' },
		});
		const avisos = await def.conflitos(ctx(), turma.horarios.map((h) => {
			const m = mudancas.find((x) => x.h.codigo === h.codigo);
			return m ? { ...h, professor: m.professor, sala: m.sala } : h;
		}), turma.codigo);
		res.json({ message: `Troca gravada em ${mudancas.length} horário(s) e ${pautas} pré-pauta(s) não lançada(s).`, pautas, avisos });
	} catch (erro) {
		falha(res, erro, 'Erro ao trocar o professor ou a sala. Nada foi alterado');
	}
}

/* ---------- criar a partir desta ---------- */

/** POST /turma/:id/copia — { descricao, data_inicio, levar_alunos }: nova turma com os dados e horários desta e geração nova. */
async function copia(req, res) {
	try {
		const origem = await turmaDa(req, codigoDe(req.params.id));
		if (!origem) return naoEncontrada(res);
		const b = req.body || {};
		const descricao = String(b.descricao || '').trim();
		const inicio = String(b.data_inicio || '').slice(0, 10);
		const problemas = [];
		if (!descricao) problemas.push('Informe o nome da nova turma');
		else if (descricao.length > 100) problemas.push('O nome deve ter até 100 caracteres');
		else {
			const [repetida] = await consultar(`SELECT ID_TURMA codigo FROM ${PED()}.turma WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:d) LIMIT 1`, { d: descricao });
			if (repetida) problemas.push(`Já existe uma turma com este nome (código ${repetida.codigo})`);
		}
		if (!dataValida(inicio)) problemas.push('Informe a data de início da nova turma');
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		const status = (await def.statusInicial(consultar, PED(), origem.empresa)) || origem.status;
		const levarAlunos = b.levar_alunos !== false && b.levar_alunos !== 'N';
		const comEmpresa = def.temColunaEmpresa(PED());
		const { codigo, resultado } = await principal.transaction(async (t) => {
			const [id] = await principal.query(`INSERT INTO ${PED()}.turma (${comEmpresa ? 'LIG_ID_EMPRESA, ' : ''}LIG_ID_STATUS, LIG_ID_CURSO, LIG_ID_PACOTE, DESCRICAO, CAPACIDADE_ALUNO, OBS,
				DATA_INICIO, DATA_CADASTRO, PERMITIR_MATRICULA, TURMA_ORIGEM_ID)
				SELECT ${comEmpresa ? ':empresa, ' : ''}:status, LIG_ID_CURSO, LIG_ID_PACOTE, :descricao, CAPACIDADE_ALUNO, OBS, :inicio, CURDATE(), PERMITIR_MATRICULA, ID_TURMA
				FROM ${PED()}.turma WHERE ID_TURMA = :origem`,
			{ replacements: { empresa: origem.empresa, status, descricao, inicio, origem: origem.codigo }, type: QueryTypes.INSERT, transaction: t });
			await executar(`INSERT INTO ${PED()}.turma_horario (LIG_ID_TURMA, LIG_ID_SUBPACOTE, LIG_ID_SALA, LIG_ID_PROFESSOR, DIA_SEMANA, HORA_INICIAL, HORA_FINAL, DATA_CADASTRO)
				SELECT :id, LIG_ID_SUBPACOTE, LIG_ID_SALA, LIG_ID_PROFESSOR, DIA_SEMANA, HORA_INICIAL, HORA_FINAL, CURDATE() FROM ${PED()}.turma_horario WHERE LIG_ID_TURMA = :origem`, { id, origem: origem.codigo }, t);
			// Os alunos ativos ficam nas duas turmas (decisão 10)
			if (levarAlunos) {
				await executar(`INSERT INTO ${PED()}.contrato_turma (LIG_ID_CONTRATO, LIG_ID_TURMA_ORIGEM, SITUACAO, DATA_CADASTRO)
					SELECT LIG_ID_CONTRATO, :id, 'True', CURDATE() FROM ${PED()}.contrato_turma WHERE LIG_ID_TURMA_ORIGEM = :origem AND SITUACAO = 'True'`, { id, origem: origem.codigo }, t);
			}
			return { codigo: id, resultado: await gerar(id, t) };
		});
		const nova = await turmaDa(req, codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: def.paraLog(nova), descricao: `${def.descricao(nova)} (criada a partir de ${origem.descricao})` });
		res.json({ message: `Turma ${descricao} criada a partir de ${origem.descricao}: ${resultado.geradas} aula(s) prevista(s).`, codigo: helper.verificarCodificarPk(codigo), pre_pauta: resultado, avisos: resultado.avisos });
	} catch (erro) {
		falha(res, erro, 'Erro ao criar a turma a partir desta. Nada foi gravado');
	}
}

/** POST /turma/conflitos — { codigo?, horarios }: avisos de sala e professor ocupados (não bloqueia). */
async function verConflitos(req, res) {
	try {
		const b = req.body || {};
		res.json({ avisos: await def.conflitos(ctx(), Array.isArray(b.horarios) ? b.horarios : [], codigoDe(b.codigo)) });
	} catch (erro) {
		falha(res, erro, 'Erro ao conferir os conflitos de horário');
	}
}

module.exports = { aulas, recalcular, justificar, prePautaManual, alunos, contratos, adicionarAluno, removerAluno, trocarProfessorSala, copia, verConflitos };
