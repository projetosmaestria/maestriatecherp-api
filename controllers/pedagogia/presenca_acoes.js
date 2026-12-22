const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const cadastros = require('./cadastros');
const pauta = require('./pauta_acoes');
const helper = require('../../utils/helper.util');
const notas = require('../../services/pedagogia/notas');

/*
 * Ações da tela Aluno x presença (Pedagogia > Turmas > Aluno x presença; desktop u_consultaAlunoPresenca.pas e, para a
 * frequência, u_consultaPresencaAvaliacao.pas; decisões de 21/12/2026). A listagem, a prévia e o filtro avançado ficam
 * no motor de cadastros (cadastros/presencas.js); justificar a falta e a reposição usam as rotas da pauta.
 *   PUT /presenca/contato                         marca ou desmarca o contato efetuado de uma ou várias faltas (1059.05)
 *   GET /presenca/contrato/:contrato/frequencia   frequência e notas do contrato por disciplina (1059.01; as notas, com a
 *                                                 média e a situação, só com a 1061.01 - Avaliações: sem ela, notas_bloqueado)
 * O desktop só marcava (sem desfazer e sem registrar quem marcou); aqui marca e desmarca, com o histórico da linha
 * (auditoria, tabela pauta_aula) e, se o usuário escrever, uma observação no histórico do aluno.
 * Linha de empresa não liberada ao usuário responde 404.
 */

const PED = () => bancoEmpresa.banco('pedagogico');
const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const def = cadastros.DEFINICOES.presencas;
const { ErroPauta, falha } = pauta;
const dataBr = (t) => (t ? String(t).slice(0, 10).split('-').reverse().join('/') : '');
const LIMITE_LOTE = 500;

const LOG = { tabela: 'pauta_aula', entidade: 'Presença do aluno', rotulos: { contato: 'Contato efetuado', justificativa: 'Falta justificada' } };

/** Lista de códigos (array ou texto separado por vírgula), sem repetidos. */
function codigos(valor) {
	const lista = Array.isArray(valor) ? valor : String(valor || '').split(',');
	return [...new Set(lista.map((v) => parseInt(v, 10)).filter((n) => n > 0))];
}

/** Linhas da chamada (aulas lançadas) das empresas liberadas ao usuário. */
async function linhasDe(req, lista) {
	await def.preparar({ consultar, PED: PED() });
	const empresa = def.EMPRESA();
	return consultar(`SELECT pa.ID_CONTROLE id, pa.LIG_ID_ALUNO aluno, pa.LIG_ID_CONTRATO contrato, IFNULL(c.NOME, '') nome, pa.PRESENCA presenca,
		IF(pa.CONTATO_EFETUADO = 'S', 'S', 'N') contato, DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d') data, t.DESCRICAO turma, IFNULL(d.DESCRICAO, '') disciplina
		FROM ${PED()}.pauta_aula pa
		JOIN ${PED()}.pauta p ON p.ID_PAUTA = pa.LIG_ID_PAUTA AND p.SITUACAO_PAUTA = 'True'
		JOIN ${PED()}.turma t ON t.ID_TURMA = p.LIG_ID_TURMA
		LEFT JOIN ${PED()}.disciplina d ON d.ID_DISCIPLINA = p.LIG_ID_DISCIPLINA
		LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = pa.LIG_ID_ALUNO
		WHERE pa.ID_CONTROLE IN (:lista) ${await filiais.condicao(req, empresa)}`, { lista });
}

/**
 * PUT /presenca/contato { controles: [..], efetuado: S|N, observacao } — tudo ou nada: com uma linha inexistente
 * (ou de empresa não liberada) responde 404; com aluno presente na aula, 422 listando (contato é para falta).
 */
async function contato(req, res) {
	try {
		const b = req.body || {};
		const lista = codigos(b.controles);
		const efetuado = String(b.efetuado || '').toUpperCase();
		const observacao = String(b.observacao || '').trim();
		const erros = [];
		if (!lista.length) erros.push('Escolha ao menos uma falta.');
		if (lista.length > LIMITE_LOTE) erros.push(`Escolha até ${LIMITE_LOTE} faltas por vez.`);
		if (!['S', 'N'].includes(efetuado)) erros.push('Informe se o contato foi efetuado (S) ou não (N).');
		if (observacao.length > 5000) erros.push('A observação deve ter até 5.000 caracteres.');
		if (erros.length) throw new ErroPauta(422, erros[0], { erros });

		const linhas = await linhasDe(req, lista);
		if (linhas.length !== lista.length) throw new ErroPauta(404, lista.length === 1 ? 'Falta não encontrada.' : 'Alguma das faltas escolhidas não foi encontrada. Atualize a lista e tente de novo.');
		const presentes = linhas.filter((l) => l.presenca === 'True');
		if (presentes.length) {
			const nomes = presentes.map((l) => `${l.nome} em ${dataBr(l.data)}`);
			throw new ErroPauta(422, 'O contato é marcado só nas faltas: desmarque os alunos presentes.', { erros: nomes.map((n) => `${n}: presente na aula`) });
		}
		const mudar = linhas.filter((l) => l.contato !== efetuado);
		const alunos = [...new Set(linhas.map((l) => Number(l.aluno)).filter(Boolean))];
		await principal.transaction(async (t) => {
			if (mudar.length) {
				await principal.query(`UPDATE ${PED()}.pauta_aula SET CONTATO_EFETUADO = :efetuado WHERE ID_CONTROLE IN (:ids)`,
					{ replacements: { efetuado, ids: mudar.map((l) => l.id) }, transaction: t });
			}
			if (observacao && efetuado === 'S') {
				for (const aluno of alunos) {
					const faltas = linhas.filter((l) => Number(l.aluno) === aluno).map((l) => `${dataBr(l.data)} (${l.turma}${l.disciplina ? ` - ${l.disciplina}` : ''})`);
					await principal.query(`INSERT INTO ${PUB()}.cad_clie_auditoria (LIG_ID_CLIENTE, LIG_ID_USUARIO, REGISTRO, STATUS, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO)
						VALUES (:aluno, :usuario, 'False', 'PEDAGÓGICO', :mensagem, CURDATE(), CURTIME())`, {
						replacements: { aluno, usuario: Number(req.userId) || 0, mensagem: `Contato sobre a falta em ${faltas.join(', ')}: ${observacao}` }, transaction: t,
					});
				}
			}
		});
		for (const l of mudar) {
			await auditoria.registrar(req, {
				...LOG, registroId: l.id, acao: 'A', antes: { contato: l.contato === 'S' ? 'Sim' : 'Não' }, depois: { contato: efetuado === 'S' ? 'Sim' : 'Não' },
				descricao: `${efetuado === 'S' ? 'Marcou' : 'Desmarcou'} o contato efetuado da falta de ${l.nome} (contrato ${l.contrato}) em ${l.turma} - ${l.disciplina} (${dataBr(l.data)})`,
			});
		}
		const n = mudar.length;
		const texto = efetuado === 'S' ? 'marcado' : 'desmarcado';
		res.json({
			message: n ? `Contato ${texto} em ${n} ${n === 1 ? 'falta' : 'faltas'}.` : `O contato já estava ${texto}.`,
			alterados: n, observacoes: observacao && efetuado === 'S' ? alunos.length : 0,
		});
	} catch (erro) {
		falha(res, erro, 'Erro ao gravar o contato efetuado');
	}
}

/**
 * Transferências do contrato (Pedagogia > Transferências, decisão de 22/12/2026): a disciplina na turma de onde o aluno
 * saiu fica marcada (transferido_em, nome_turma_destino) e, na mesma disciplina da turma de destino, a frequência passa a
 * somar as aulas das duas turmas (frequencia_turma guarda a da turma sozinha; frequencia_somada diz de onde vieram as
 * aulas). As transferências são lidas em ordem de data, para que A → B → C some as três.
 */
async function somarTransferencias(contrato, lista) {
	const transferencias = await consultar(`SELECT ct.LIG_ID_TURMA_ORIGEM origem, ct.LIG_ID_TURMA_DESTINO destino, IFNULL(td.DESCRICAO, '') nome_destino,
		DATE_FORMAT(NULLIF(ct.DATA_TRANSFERENCIA, '0000-00-00'), '%Y-%m-%d') data
		FROM ${PED()}.contrato_turma ct LEFT JOIN ${PED()}.turma td ON td.ID_TURMA = ct.LIG_ID_TURMA_DESTINO
		WHERE ct.LIG_ID_CONTRATO = :contrato AND ct.SITUACAO = 'False' AND ct.LIG_ID_TURMA_DESTINO IS NOT NULL AND ct.LIG_ID_TURMA_DESTINO <> 0
		ORDER BY ct.DATA_TRANSFERENCIA, ct.ID_CONTROLE`, { contrato });
	if (!transferencias.length) return;
	for (const d of lista) {
		d.aulas_somadas = d.aulas;
		d.presentes_somados = d.presencas + d.repostas;
	}
	for (const t of transferencias) {
		for (const o of lista.filter((d) => d.turma === Number(t.origem))) {
			o.transferido_em = t.data || '';
			o.nome_turma_destino = t.nome_destino;
			const destino = lista.find((d) => d.turma === Number(t.destino) && d.disciplina === o.disciplina);
			if (!destino) continue;
			destino.aulas_somadas += o.aulas_somadas;
			destino.presentes_somados += o.presentes_somados;
			if (destino.frequencia_turma === undefined) destino.frequencia_turma = destino.frequencia;
			destino.frequencia = destino.aulas_somadas ? Math.round((destino.presentes_somados * 1000) / destino.aulas_somadas) / 10 : null;
			destino.frequencia_somada = [...(destino.frequencia_somada || []), { turma: o.turma, nome_turma: o.nome_turma, aulas: o.aulas }];
		}
	}
	for (const d of lista) {
		delete d.aulas_somadas;
		delete d.presentes_somados;
	}
}

/**
 * GET /presenca/contrato/:contrato/frequencia — por disciplina das turmas do contrato (aulas lançadas): aulas, presenças
 * (a reposição com presença vale presença), faltas justificadas, faltas e o percentual de frequência (como a tela
 * Presenças e Avaliações do desktop, sem as avaliações, que ficam para a etapa das Avaliações). Só as turmas das
 * empresas liberadas; contrato sem aula visível responde 404.
 */
async function frequencia(req, res) {
	try {
		const contrato = parseInt(req.params.contrato, 10) || 0;
		await def.preparar({ consultar, PED: PED() });
		const restricao = await filiais.condicao(req, def.EMPRESA());
		const disciplinas = await consultar(`SELECT p.LIG_ID_TURMA turma, t.DESCRICAO nome_turma, p.LIG_ID_DISCIPLINA disciplina, IFNULL(d.DESCRICAO, '') nome_disciplina,
			COUNT(*) aulas,
			SUM(IFNULL(pa.PRESENCA, '') = 'True') presencas,
			SUM(IFNULL(pa.PRESENCA, 'False') <> 'True' AND IFNULL(r.PRESENCA, '') = 'True') repostas,
			SUM(IFNULL(pa.PRESENCA, 'False') <> 'True' AND IFNULL(r.PRESENCA, '') <> 'True' AND IFNULL(pa.FALTA_JUSTIFICADA, '') = 'True') justificadas,
			SUM(IFNULL(pa.PRESENCA, 'False') <> 'True' AND IFNULL(r.PRESENCA, '') <> 'True') faltas,
			DATE_FORMAT(MIN(p.AULA_DATA), '%Y-%m-%d') primeira, DATE_FORMAT(MAX(p.AULA_DATA), '%Y-%m-%d') ultima,
			MAX(IF(EXISTS (SELECT 1 FROM ${PED()}.pauta pf WHERE pf.LIG_ID_TURMA = p.LIG_ID_TURMA AND pf.LIG_ID_DISCIPLINA = p.LIG_ID_DISCIPLINA AND pf.SITUACAO_DISCIPLINA = 'True'), 1, 0)) finalizada,
			(SELECT COUNT(*) FROM ${PED()}.pauta pp WHERE pp.LIG_ID_TURMA = p.LIG_ID_TURMA AND pp.LIG_ID_DISCIPLINA = p.LIG_ID_DISCIPLINA AND pp.SITUACAO_PAUTA <> 'True') previstas
			FROM ${PED()}.pauta_aula pa
			JOIN ${PED()}.pauta p ON p.ID_PAUTA = pa.LIG_ID_PAUTA AND p.SITUACAO_PAUTA = 'True'
			JOIN ${PED()}.turma t ON t.ID_TURMA = p.LIG_ID_TURMA
			LEFT JOIN ${PED()}.disciplina d ON d.ID_DISCIPLINA = p.LIG_ID_DISCIPLINA
			LEFT JOIN ${PED()}.pauta_aula_reposicao r ON r.ID_REPOSICAO = (SELECT MAX(r2.ID_REPOSICAO) FROM ${PED()}.pauta_aula_reposicao r2 WHERE r2.LIG_ID_PAUTA_AULA = pa.ID_CONTROLE)
			WHERE pa.LIG_ID_CONTRATO = :contrato ${restricao}
			GROUP BY p.LIG_ID_TURMA, t.DESCRICAO, p.LIG_ID_DISCIPLINA, d.DESCRICAO
			ORDER BY MIN(p.AULA_DATA), d.DESCRICAO`, { contrato });
		if (!disciplinas.length) throw new ErroPauta(404, 'Este contrato não tem aulas lançadas nas turmas das empresas liberadas para você.');
		const [cab] = await consultar(`SELECT o.CODIGO contrato, IFNULL(c.NOME, '') aluno, o.CLIENTE cliente, IFNULL(TRIM(st.DESCRICAO), '') status, IFNULL(st.COR, 0) cor
			FROM ${PRI()}.cad_orca o LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = o.STATUS
			WHERE o.CODIGO = :contrato`, { contrato }).catch(() => []);
		const num = (v) => Number(v) || 0;
		const lista = disciplinas.map((d) => {
			const aulas = num(d.aulas);
			const presentes = num(d.presencas) + num(d.repostas);
			return {
				turma: num(d.turma), nome_turma: d.nome_turma, disciplina: num(d.disciplina), nome_disciplina: d.nome_disciplina,
				aulas, presencas: num(d.presencas), repostas: num(d.repostas), justificadas: num(d.justificadas), faltas: num(d.faltas),
				frequencia: aulas ? Math.round((presentes * 1000) / aulas) / 10 : null,
				primeira: d.primeira, ultima: d.ultima, previstas: num(d.previstas), finalizada: num(d.finalizada) ? 'S' : 'N',
			};
		});
		await somarTransferencias(contrato, lista);
		// Notas de cada disciplina (Pedagogia > Avaliações): só para quem consulta avaliações
		let notasBloqueado = '';
		if (await helper.verificarPermissao('1061.01', req.userId)) {
			await cadastros.DEFINICOES.avaliacoes.preparar({ consultar, PED: PED() });
			for (const d of lista) {
				Object.assign(d, await notas.doContrato({ consultar, PED: PED(), PUB: PUB() }, contrato, d.turma, d.disciplina, d.frequencia));
				if (d.transferido_em !== undefined) d.situacao = 'TRANSFERIDO';
			}
		} else {
			notasBloqueado = require('../../middlewares/permissao_pedagogia').mensagem('1061.01');
		}
		const soma = (k) => lista.reduce((s, d) => s + d[k], 0);
		const aulas = soma('aulas');
		res.json({
			contrato, aluno: (cab && cab.aluno) || '', cliente: cab ? num(cab.cliente) : 0, status: (cab && cab.status) || '', cor_status: cab ? num(cab.cor) : 0,
			disciplinas: lista, notas_bloqueado: notasBloqueado, situacoes: notas.SITUACOES,
			total: {
				aulas, presencas: soma('presencas'), repostas: soma('repostas'), justificadas: soma('justificadas'), faltas: soma('faltas'),
				frequencia: aulas ? Math.round(((soma('presencas') + soma('repostas')) * 1000) / aulas) / 10 : null,
			},
		});
	} catch (erro) {
		falha(res, erro, 'Erro ao consultar a frequência do contrato');
	}
}

module.exports = { contato, frequencia, LOG };
