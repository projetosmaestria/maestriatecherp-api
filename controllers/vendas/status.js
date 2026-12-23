const bancoEmpresa = require('../../utils/banco_empresa');
const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const Status = require('../../models/vendas/status');
const Pedido = require('../../models/vendas/pedido');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosStatus = require('./status_filtros');

// Permissões de Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > 1004 - Status
// (a consulta não é barrada: a lista de status é usada por orçamentos, pedidos, O.S. e outras telas)
const PERMISSAO_NOVO = '1004.02';
const PERMISSAO_ALTERAR = '1004.03';
const PERMISSAO_EXCLUIR = '1004.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 1004 - Status';

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} status.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'cad_status',
	entidade: 'Status',
	rotulos: {
		descricao: 'Descrição', cor: 'Cor', situacao: 'Situação', ordem: 'Ordem',
		exibir_em_orcamentos: 'Orçamentos', exibir_em_pedidos: 'Pedidos', aprovar_ordem_servico: 'Aprova ordem de serviço',
		site: 'Site', visivel_cliente_online: 'Visível ao cliente online', status_projeto: 'Projetos', mostrar_financeiro: 'Financeiro',
		mostrar_fase: 'CRM: fase', mostrar_lead: 'CRM: situação do lead', encerra_estrategia: 'CRM: encerra a estratégia',
		mostrar_historico_obs: 'CRM: tipo de nota',
		mostrar_motivo_pausa: 'PPCP: motivo de pausa',
		mostrar_contrato: 'Pedagógico: movimentações de contratos',
		mostrar_turma: 'Pedagógico: status de turma',
		nao_exibir_turma_consulta: 'Pedagógico: oculta a turma na consulta',
		contar_aluno_turma: 'Pedagógico: conta aluno na turma',
		mostrar_pauta: 'Pedagógico: pautas de chamada',
		frequencia_aluno_turma: 'Pedagógico: aluno frequente (evasão)',
		mostrar_avaliacao: 'Pedagógico: tipo de avaliação',
		mostrar_curso: 'Pedagógico: categoria de curso',
		mostrar_extra_classe: 'Pedagógico: atividade extra classe',
	},
};
// A cor é gravada como inteiro BGR (TColor do Delphi); no log fica no formato #RRGGBB
const paraLog = (s) => {
	if (!s) return s;
	// Cópia: no Sequelize 5, get({ plain: true }) devolve o próprio dataValues do registro
	const dados = { ...(typeof s.get === 'function' ? s.get({ plain: true }) : s) };
	const cor = Number(dados.cor) || 0;
	dados.cor = '#' + [cor & 0xFF, (cor >> 8) & 0xFF, (cor >> 16) & 0xFF].map((c) => c.toString(16).padStart(2, '0')).join('');
	return dados;
};

const CAMPOS_SIM_NAO = ['exibir_em_orcamentos', 'exibir_em_pedidos', 'aprovar_ordem_servico', 'site', 'visivel_cliente_online'];
const CAMPOS_PEDAGOGICO = ['mostrar_contrato', 'mostrar_turma', 'nao_exibir_turma_consulta', 'contar_aluno_turma', 'mostrar_pauta', 'frequencia_aluno_turma', 'mostrar_avaliacao', 'mostrar_curso', 'mostrar_extra_classe'];
const CAMPOS_TRUE_FALSE = ['situacao', 'status_projeto', 'mostrar_financeiro', 'mostrar_fase', 'mostrar_lead', 'encerra_estrategia', 'mostrar_historico_obs', 'mostrar_motivo_pausa', ...CAMPOS_PEDAGOGICO];
// Campos de ordenação da listagem (os da tabela; as colunas calculadas ordenam por col_<chave>)
const ORDENACOES = Object.fromEntries(['codigo', 'descricao', 'ordem', 'situacao', 'cor', 'data_cadastro', 'data_alteracao', ...CAMPOS_SIM_NAO].map((c) => [c, c]));

// Tabelas que guardam o código do status. As que não têm chave estrangeira (ex.: orçamentos e pedidos)
// precisam ser conferidas antes de excluir, senão os registros ficam apontando para um status inexistente.
const PUBLICO = bancoEmpresa.banco('publico');
const PRODUCAO = bancoEmpresa.banco('producao');
const PEDAGOGICO = bancoEmpresa.banco('pedagogico');
const USOS = () => [
	{ nome: 'orçamentos e pedidos', sql: 'SELECT COUNT(*) qtd FROM cad_orca WHERE STATUS = :codigo' },
	{ nome: 'compras', sql: 'SELECT COUNT(*) qtd FROM cad_comp WHERE status = :codigo' },
	{ nome: 'agenda', sql: 'SELECT COUNT(*) qtd FROM agenda WHERE status = :codigo' },
	{ nome: 'movimentação de O.S.', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.movimento_status_ordem_servico WHERE :codigo IN (STATUS_ID, STATUS_PROXIMO_ID)` },
	{ nome: 'status por O.S.', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.status_os WHERE STATUS = :codigo` },
	{ nome: 'status por tipo', sql: `SELECT (SELECT COUNT(*) FROM ${PUBLICO}.status_tipo WHERE STATUS = :codigo) + (SELECT COUNT(*) FROM ${PUBLICO}.status_tipo_os WHERE STATUS = :codigo) qtd` },
	// Motivo de pausa do PPCP (apontamentos); o banco de produção não existe em toda empresa
	{ nome: 'paradas de produção', opcional: true, sql: `SELECT COUNT(*) qtd FROM ${PRODUCAO}.apontamento_parada WHERE LIG_ID_STATUS = :codigo` },
	{ nome: 'integração Mercos', sql: `SELECT (SELECT COUNT(*) FROM ${PUBLICO}.status_mercos_ids WHERE STATUS_ID = :codigo) + (SELECT COUNT(*) FROM ${PUBLICO}.status_mercos_filial WHERE STATUS_ID = :codigo) qtd` },
	// Pedagógico (o banco da Pedagogia não existe em toda empresa)
	{ nome: 'avaliações de turma', opcional: true, sql: `SELECT COUNT(*) qtd FROM ${PEDAGOGICO}.avaliacoes WHERE LIG_ID_TIPOAVALIACAO = :codigo` },
	{ nome: 'turmas', opcional: true, sql: `SELECT COUNT(*) qtd FROM ${PEDAGOGICO}.turma WHERE LIG_ID_STATUS = :codigo` },
	{ nome: 'chamadas de aula', opcional: true, sql: `SELECT COUNT(*) qtd FROM ${PEDAGOGICO}.pauta_aula WHERE LIG_ID_STATUS = :codigo` },
	{ nome: 'cursos (categoria)', opcional: true, sql: `SELECT COUNT(*) qtd FROM ${PEDAGOGICO}.curso WHERE LIG_ID_CATEGORIA = :codigo` },
	{ nome: 'atividades extra classe', opcional: true, sql: `SELECT COUNT(*) qtd FROM ${PEDAGOGICO}.extra_classe WHERE LIG_ID_STATUS = :codigo` },
];

/**
 * GET /status — listagem (texto, situacao, uso, avancado, somente_total, colunas, ordem, offset, limit).
 * Sem "situacao", só os ativos (comportamento usado pelas outras telas); sem "limit", todos.
 */
module.exports.index = async function(req, res) {
	try{
		const params = req.query
		const where = []

		// Sem o parâmetro, mantém o comportamento usado pelas outras telas: só status ativos
		const situacao = params.situacao === undefined ? 'True' : String(params.situacao)
		if (situacao !== '') where.push({ SITUACAO: situacao === 'False' ? 'False' : 'True' })

		const texto = String(params.texto || '').trim()
		if (texto) {
			const busca = [{ DESCRICAO: { [Op.like]: `%${texto}%` } }]
			if (/^\d+$/.test(texto)) busca.push({ CODIGO: Number(texto) })
			where.push({ [Op.or]: busca })
		}

		// uso=exibir_em_pedidos (etc.): só os status marcados para aquele uso
		if (CAMPOS_SIM_NAO.includes(params.uso)) where.push({ [Status.rawAttributes[params.uso].field]: 'S' })

		// Filtro avançado: só campos do catálogo (controllers/vendas/status_filtros.js), valores escapados
		if (params.avancado) {
			try {
				const compilado = compilar(params.avancado, filtrosStatus.campos(), { permitido: await filtrosStatus.permitido(req) })
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => principal.escape(v))) })
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] })
				throw erro
			}
		}

		const condicao = { where: { [Op.and]: where } }
		if (params.somente_total === '1') return res.json({ total: await Status.count(condicao) })

		// Colunas escolhidas na grid que não são campos da tabela entram como col_<chave>
		const catalogo = filtrosStatus.colunas()
		const extras = params.colunas ? colunasGrid.colunasValidas(catalogo, params.colunas).filter((c) => catalogo[c].sql) : []
		if (extras.length) condicao.attributes = { include: extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`]) }
		condicao.order = ordenacao(params.ordem, extras)

		const limit = parseInt(params.limit, 10)
		if (limit > 0) {
			condicao.limit = limit
			condicao.offset = Math.max(parseInt(params.offset, 10) || 0, 0)
		}

		const total = await Status.count({ where: condicao.where })
		const lista_status = (await Status.findAll(condicao)).map(s => s.dataValues)

		res.json({ "total": total, "data": lista_status })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

// Ordem padrão: campo "ordem" (vazios por último) e depois o código
function ordenacao(ordemPedida, extras = []) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0]
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'
		// Status sem ordem ficam por último nas duas direções
		if (pedida && pedida.campo === 'ordem') return [[Sequelize.literal('ORDEM IS NULL'), 'ASC'], ['ordem', direcao], ['codigo', 'ASC']]
		if (pedida && ORDENACOES[pedida.campo]) return [[ORDENACOES[pedida.campo], direcao], ['codigo', 'ASC']]
		if (pedida && extras.includes(pedida.campo)) return [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['codigo', 'ASC']]
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return [[Sequelize.literal('ORDEM IS NULL'), 'ASC'], ['ordem', 'ASC'], ['codigo', 'ASC']]
}

/** GET /status/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosStatus.catalogo(req, res)

module.exports.update_os = async function(req, res) {
    try{
        console.log(req.body)
        let pedido = await Pedido.findOne({ where: { codigo: req.body.os }})
        let status = await Status.findOne({ where: { codigo: req.body.status }})

        if(pedido != null && status != null){
            pedido = pedido.dataValues
            status = status.dataValues

            pedido.status = status.codigo

            await Pedido.update({ status: status.codigo },{ where: { codigo: pedido.codigo }})

            res.json({'success':true})
        }else{
            res.status(401).send('OS ou status não encontrados!')
        }
    }catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function (req, res) {
	try {
		const status = await Status.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) } });
		if (!status) return res.status(404).json({ message: 'Status não encontrado.' });
		res.json(status);
	} catch (erro) {
		console.log(erro)
		res.status(500).send({ erro: erro.message || erro })
	}
}

// Monta os dados gravados a partir do corpo, só com campos conhecidos; devolve a lista de problemas
function montarDados(body, criando) {
	const dados = {}
	const problemas = []

	if (criando || body.descricao !== undefined) {
		dados.descricao = String(body.descricao || '').trim()
		if (!dados.descricao) problemas.push('Informe a descrição')
		else if (dados.descricao.length > 50) problemas.push('A descrição deve ter até 50 caracteres')
	}
	if (criando || body.cor !== undefined) {
		dados.cor = Number(body.cor)
		if (!Number.isInteger(dados.cor) || dados.cor < 0 || dados.cor > 0xFFFFFF) problemas.push('Cor inválida')
	}
	if (body.ordem !== undefined) {
		dados.ordem = body.ordem === '' || body.ordem === null ? null : Number(body.ordem)
		if (dados.ordem !== null && (!Number.isInteger(dados.ordem) || dados.ordem < 0 || dados.ordem > 99)) problemas.push('A ordem deve ser um número de 0 a 99')
	}
	for (const campo of CAMPOS_SIM_NAO) {
		if (body[campo] !== undefined) dados[campo] = body[campo] === 'S' || body[campo] === true ? 'S' : 'N'
	}
	for (const campo of CAMPOS_TRUE_FALSE) {
		if (body[campo] !== undefined) dados[campo] = body[campo] === 'True' || body[campo] === true ? 'True' : 'False'
	}
	// Telas antigas enviavam "ativo" no lugar de "situacao"
	if (body.situacao === undefined && body.ativo !== undefined) dados.situacao = body.ativo === 'True' || body.ativo === true ? 'True' : 'False'

	return { dados, problemas }
}

function hoje() {
	return new Date().toISOString().split('T')[0]
}

function respostaErroGravacao(res, erro) {
	if (erro && erro.name === 'SequelizeUniqueConstraintError') {
		return res.status(422).json({ message: 'Já existe um status com esta descrição e esta cor.' })
	}
	console.log(erro)
	return res.status(500).send({ erro: erro.message || erro })
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (1004.02)')
	const { dados, problemas } = montarDados(req.body || {}, true)
	if (problemas.length) return res.status(422).json({ message: problemas.join('; ') })

	try {
		dados.situacao = dados.situacao || 'True'
		dados.data_cadastro = hoje()
		dados.data_alteracao = hoje()
		const status = await Status.create(dados);
		await auditoria.registrar(req, { ...LOG, registroId: status.get('codigo'), acao: 'I', depois: paraLog(status), descricao: status.descricao })
		await require('../../services/integracao/mercos/enfileirar').aoGravar('STATUS', Number(helper.verificarDecodificarPk(status.get('codigo'))))
		res.json(status);
	} catch (erro) {
		respostaErroGravacao(res, erro)
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (1004.03)')
	const id = req.params.id;
	const { dados, problemas } = montarDados(req.body || {}, false)
	if (problemas.length) return res.status(422).json({ message: problemas.join('; ') })

	try {
		const foundItem = await Status.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
		if (!foundItem) return res.status(404).json({ message: `Status ${id} não encontrado.` });

		const antes = paraLog(foundItem)
		dados.data_alteracao = hoje()
		await foundItem.update(dados)
		await auditoria.registrar(req, { ...LOG, registroId: foundItem.get('codigo'), acao: 'A', antes, depois: paraLog(foundItem), descricao: foundItem.descricao })
		await require('../../services/integracao/mercos/enfileirar').aoGravar('STATUS', Number(helper.verificarDecodificarPk(foundItem.get('codigo'))))
		res.json(foundItem)
	} catch (erro) {
		respostaErroGravacao(res, erro)
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (1004.04)')
	const id = req.params.id;
	const list_ids = id.split(',').map(value => helper.verificarDecodificarPk(value));

	try {
		// Status em uso não pode ser excluído: o caminho é inativar
		const emUso = []
		for (const codigo of list_ids) {
			const usos = []
			for (const uso of USOS()) {
				const [linha] = await principal.query(uso.sql, { replacements: { codigo }, type: QueryTypes.SELECT })
					.catch((erro) => { if (uso.opcional) return []; throw erro })
				if (linha && Number(linha.qtd) > 0) usos.push(`${uso.nome} (${linha.qtd})`)
			}
			if (usos.length) {
				const registro = await Status.findOne({ where: { codigo }, attributes: ['codigo', 'descricao'] })
				emUso.push(`${codigo} - ${registro ? registro.descricao : 'status'}: ${usos.join(', ')}`)
			}
		}
		if (emUso.length) {
			// Tudo ou nada: com algum status em uso, nenhum dos selecionados é excluído
			return res.status(409).json({ message: `Nenhum status foi excluído: há status em uso, que devem ser inativados. ${emUso.join('; ')}` })
		}

		const excluidos = await Status.findAll({ where: { codigo: { [Op.in]: list_ids } } })
		const codigosMercos = await require('../../services/integracao/mercos/enfileirar').codigosNaMercos('STATUS', list_ids)
		const num = await Status.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		for (const antes of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: antes.get('codigo'), acao: 'E', antes: paraLog(antes), descricao: antes.descricao })
		}
		await require('../../services/integracao/mercos/enfileirar').aoExcluir('STATUS', codigosMercos)
		if (num > 0) return res.json({ message: `Status ${id} removido(s).` })
		res.status(404).json({ message: `Status ${id} não encontrado(s).` })
	} catch (erro) {
		// Chave estrangeira de outro módulo (CRM, pedagógico, editora...) bloqueou a exclusão
		if (erro && erro.name === 'SequelizeForeignKeyConstraintError') {
			return res.status(409).json({ message: 'Status em uso em outro módulo do MaestriaTech; inative-o em vez de excluir.' })
		}
		console.log(erro)
		res.status(500).send({ erro: erro.message || erro })
	}
}
