const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const Motorista = require('../../models/geral/motorista');
const Motorista_Veiculo = require('../../models/geral/motorista_veiculo');
const principal = require('../../databases/sq_principal');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const listagem = require('../../utils/listagem_cadastro');
const filtrosMotorista = require('./motorista_filtros');

// Cadastros > Colaboradores > Configurar Permissões > 1000 - Motoristas (faixa reservada ao SAX Web)
const PERMISSAO_NOVO = '1000.02';
const PERMISSAO_ALTERAR = '1000.03';
const PERMISSAO_EXCLUIR = '1000.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Veículos &gt; 1000 - Motoristas';

const CATEGORIAS = ['A', 'B', 'C', 'D', 'E', 'AB', 'AC', 'AD', 'AE'];
const ORDENACOES = {
	codigo: 'id', id: 'id', nome: 'nome', validade: 'validade', categoria: 'categoria', cnh: 'cnh', cpf: 'cpf', data_cadastro: 'data_cadastro',
	qtd_veiculos: Sequelize.literal('`qtd_veiculos`'),
};
const PRINCIPAL = bancoEmpresa.banco('principal');
const QTD_VEICULOS = () => Sequelize.literal(`(SELECT COUNT(*) FROM ${PRINCIPAL}.motorista_veiculo mv WHERE mv.MOTORISTA_ID = cad_motorista.ID)`);

// Tabelas que guardam o código do motorista (sem chave estrangeira: o desktop grava 0 para "sem motorista").
// Só a pesagem usa este cadastro (desktop _Shared/Pesagem.pas e CadPesagem.pas): o motorista do CT-e
// (cad_cte.ID_MOTORISTA) e o do lote de pedidos (lotes_ped.MOTORISTA) são colaboradores (cad_vend), e conferi-los
// aqui barrava a exclusão de um motorista só porque um colaborador tinha o mesmo código.
const USOS = [
	{ nome: 'pesagens', sql: 'SELECT COUNT(*) qtd FROM cad_pesagem WHERE MOTORISTA_ID = :codigo' },
];

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'cad_motorista',
	entidade: 'Motorista',
	rotulos: { nome: 'Nome', cpf: 'CPF', cnh: 'CNH', categoria: 'Categoria', validade: 'Validade da CNH', veiculos: 'Veículos' },
	ignorar: ['id', 'qtd_veiculos'],
};

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} motoristas.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const soDigitos = (valor) => String(valor || '').replace(/\D/g, '');

function cpfValido(cpf) {
	if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
	for (const tamanho of [9, 10]) {
		let soma = 0;
		for (let i = 0; i < tamanho; i++) soma += Number(cpf[i]) * (tamanho + 1 - i);
		const digito = (soma * 10) % 11 % 10;
		if (digito !== Number(cpf[tamanho])) return false;
	}
	return true;
}

const formatarCpf = (cpf) => cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');

// Datas "0000-00-00" do desktop ficam vazias
const dataValida = (data) => (data && /^\d{4}-\d{2}-\d{2}$/.test(String(data)) && !String(data).startsWith('0000') ? String(data) : null);

function hoje() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Veículos do motorista com placa, marca e modelo, na ordem da placa
async function veiculosDoMotorista(codigo) {
	return publico.query(
		`SELECT v.CODIGO codigo, v.PLACA placa, v.FROTA frota, v.ANO ano, ma.DESCRICAO marca, mo.DESCRICAO modelo
		   FROM ${PRINCIPAL}.motorista_veiculo mv
		   JOIN cad_veic v ON v.CODIGO = mv.VEICULO_ID
		   LEFT JOIN cad_marc ma ON ma.CODIGO = v.MARCA
		   LEFT JOIN cad_mode mo ON mo.CODIGO = v.MODELO
		  WHERE mv.MOTORISTA_ID = :codigo
		  ORDER BY v.PLACA`,
		{ replacements: { codigo }, type: QueryTypes.SELECT }
	);
}

function paraTela(motorista, veiculos) {
	const dados = { ...motorista.get({ plain: true }) };
	dados.codigo = dados.id;
	dados.validade = dataValida(dados.validade);
	dados.data_cadastro = dataValida(dados.data_cadastro);
	if (veiculos) dados.veiculos = veiculos.map((v) => ({ ...v, codigo: helper.verificarCodificarPk(v.codigo) }));
	return dados;
}

// Registro no formato do log: os veículos viram a lista de placas
function paraLog(motorista, veiculos) {
	if (!motorista) return null;
	const dados = { ...motorista.get({ plain: true }) };
	dados.validade = dataValida(dados.validade);
	dados.veiculos = veiculos.map((v) => v.placa).filter(Boolean).sort().join(', ');
	return dados;
}

// Monta os dados gravados a partir do corpo; devolve os problemas encontrados
async function montarDados(body, criando, codigoAtual = null) {
	const dados = {};
	const problemas = [];

	if (criando || body.nome !== undefined) {
		dados.nome = String(body.nome || '').trim();
		if (!dados.nome) problemas.push('Informe o nome');
		else if (dados.nome.length > 200) problemas.push('O nome deve ter até 200 caracteres');
	}
	if (criando || body.cpf !== undefined) {
		const cpf = soDigitos(body.cpf);
		if (!cpfValido(cpf)) {
			problemas.push('CPF inválido');
		} else {
			dados.cpf = formatarCpf(cpf);
			const where = { [Op.or]: [{ cpf: dados.cpf }, { cpf }] };
			if (codigoAtual) where.id = { [Op.ne]: codigoAtual };
			if (await Motorista.count({ where })) problemas.push('Já existe um motorista com este CPF');
		}
	}
	if (criando || body.cnh !== undefined) {
		dados.cnh = soDigitos(body.cnh);
		if (!/^\d{9,11}$/.test(dados.cnh)) problemas.push('CNH inválida (9 a 11 números)');
	}
	if (criando || body.categoria !== undefined) {
		dados.categoria = String(body.categoria || '').trim().toUpperCase();
		if (!CATEGORIAS.includes(dados.categoria)) problemas.push('Categoria da CNH inválida');
	}
	if (criando || body.validade !== undefined) {
		dados.validade = dataValida(body.validade);
		if (!dados.validade) problemas.push('Informe a validade da CNH');
	}

	// Veículos: lista de códigos de cad_veic
	let veiculos;
	if (body.veiculos !== undefined) {
		if (!Array.isArray(body.veiculos)) {
			problemas.push('Veículos inválidos');
		} else {
			veiculos = [...new Set(body.veiculos.map((v) => Number(helper.verificarDecodificarPk(v))).filter((v) => Number.isInteger(v) && v > 0))];
			if (veiculos.length) {
				const existentes = await publico.query('SELECT CODIGO codigo FROM cad_veic WHERE CODIGO IN (:veiculos)', { replacements: { veiculos }, type: QueryTypes.SELECT });
				const encontrados = existentes.map((v) => Number(v.codigo));
				const faltando = veiculos.filter((v) => !encontrados.includes(v));
				if (faltando.length) problemas.push(`Veículos não encontrados: ${faltando.join(', ')}`);
			}
		}
	}
	return { dados, veiculos, problemas };
}

// Grava a lista de veículos por diferença (os vínculos ficam no banco _principal)
async function salvarVeiculos(codigo, veiculos) {
	await principal.transaction(async (transaction) => {
		const atuais = (await Motorista_Veiculo.findAll({ where: { motorista_id: codigo }, raw: true, transaction })).map((v) => Number(v.veiculo_id));
		const remover = atuais.filter((v) => !veiculos.includes(v));
		const incluir = veiculos.filter((v) => !atuais.includes(v));
		if (remover.length) await Motorista_Veiculo.destroy({ where: { motorista_id: codigo, veiculo_id: { [Op.in]: remover } }, transaction });
		if (incluir.length) await Motorista_Veiculo.bulkCreate(incluir.map((veiculo_id) => ({ motorista_id: codigo, veiculo_id })), { transaction });
	});
}

/*
 * GET /motorista — listagem (texto, cnh, avancado, somente_total, colunas, ordem, offset, limit; limit -1 = todos).
 * Sem `avancado` e sem `colunas` a resposta é a de sempre.
 */
module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		if (texto) {
			const busca = [{ nome: { [Op.like]: `%${texto}%` } }];
			const digitos = soDigitos(texto);
			if (digitos) {
				busca.push(Sequelize.where(Sequelize.fn('REPLACE', Sequelize.fn('REPLACE', Sequelize.col('CPF'), '.', ''), '-', ''), { [Op.like]: `%${digitos}%` }));
				busca.push({ cnh: { [Op.like]: `%${digitos}%` } });
			}
			if (/^\d+$/.test(texto)) busca.push({ id: Number(texto) });
			where.push({ [Op.or]: busca });
		}
		// cnh=vencida | a_vencer (próximos 30 dias) | valida
		const dia = hoje();
		const em30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
		if (q.cnh === 'vencida') where.push({ validade: { [Op.lt]: dia, [Op.gt]: '1900-01-01' } });
		if (q.cnh === 'a_vencer') where.push({ validade: { [Op.between]: [dia, em30] } });
		if (q.cnh === 'valida') where.push({ validade: { [Op.gte]: dia } });

		// Filtro avançado: só campos do catálogo (motorista_filtros.js), valores escapados
		try {
			const avancado = await listagem.condicaoAvancada(q, filtrosMotorista, req, (v) => publico.escape(v));
			if (avancado) where.push(avancado);
		} catch (erro) {
			if (listagem.respondeuFiltroInvalido(erro, res)) return;
			throw erro;
		}

		const condicao = { where: { [Op.and]: where } };
		if (q.somente_total === '1') return res.json({ total: await Motorista.count(condicao) });

		// Colunas escolhidas na grid que não são campos da tabela entram como col_<chave>
		const catalogo = filtrosMotorista.colunas();
		const extras = listagem.colunasExtras(catalogo, q.colunas);
		condicao.attributes = { include: [[QTD_VEICULOS(), 'qtd_veiculos'], ...listagem.atributosExtras(catalogo, extras)] };
		condicao.order = listagem.ordem(q, ORDENACOES, extras, [['nome', 'ASC'], ['id', 'ASC']], ['id', 'ASC']);

		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await Motorista.count({ where: condicao.where });
		const motoristas = (await Motorista.findAll(condicao)).map((m) => paraTela(m));
		res.json({ total, data: motoristas });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** GET /motorista/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosMotorista.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		const codigo = helper.verificarDecodificarPk(req.params.id);
		const motorista = await Motorista.findOne({ where: { id: codigo } });
		if (!motorista) return res.status(404).json({ message: 'Motorista não encontrado.' });
		res.json(paraTela(motorista, await veiculosDoMotorista(codigo)));
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (1000.02)');

	let motorista = null;
	try {
		const { dados, veiculos = [], problemas } = await montarDados(req.body || {}, true);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		dados.data_cadastro = hoje();
		motorista = await Motorista.create(dados);
		const codigo = Number(helper.verificarDecodificarPk(motorista.id));
		if (veiculos.length) await salvarVeiculos(codigo, veiculos);

		const lista = await veiculosDoMotorista(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(motorista, lista), descricao: motorista.nome });
		res.json(paraTela(motorista, lista));
	} catch (erro) {
		// Motorista e veículos ficam em bancos diferentes: se os veículos falharem, desfaz o cadastro
		if (motorista) await motorista.destroy().catch(() => {});
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (1000.03)');

	const id = req.params.id;
	try {
		const codigo = Number(helper.verificarDecodificarPk(id));
		const motorista = await Motorista.findOne({ where: { id: codigo } });
		if (!motorista) return res.status(404).json({ message: `Motorista ${id} não encontrado.` });

		const { dados, veiculos, problemas } = await montarDados(req.body || {}, false, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = paraLog(motorista, await veiculosDoMotorista(codigo));
		await motorista.update(dados);
		if (veiculos) await salvarVeiculos(codigo, veiculos);

		const lista = await veiculosDoMotorista(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois: paraLog(motorista, lista), descricao: motorista.nome });
		res.json(paraTela(motorista, lista));
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (1000.04)');

	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)));

	try {
		// Motorista usado em documentos não pode ser excluído
		const emUso = [];
		for (const codigo of codigos) {
			const usos = [];
			for (const uso of USOS) {
				const [linha] = await principal.query(uso.sql, { replacements: { codigo }, type: QueryTypes.SELECT });
				if (linha && Number(linha.qtd) > 0) usos.push(`${uso.nome} (${linha.qtd})`);
			}
			if (usos.length) emUso.push(`Motorista ${codigo}: ${usos.join(', ')}`);
		}
		if (emUso.length) return res.status(409).json({ message: `Motorista em uso não pode ser excluído. ${emUso.join('; ')}` });

		const excluidos = [];
		for (const codigo of codigos) {
			const motorista = await Motorista.findOne({ where: { id: codigo } });
			if (motorista) excluidos.push({ codigo, antes: paraLog(motorista, await veiculosDoMotorista(codigo)), nome: motorista.nome });
		}

		// Vínculos com veículos saem junto (sem chave estrangeira em bancos que ainda não rodaram o script)
		await Motorista_Veiculo.destroy({ where: { motorista_id: { [Op.in]: codigos } } });
		const num = await Motorista.destroy({ where: { id: { [Op.in]: codigos } } });

		for (const e of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: e.codigo, acao: 'E', antes: e.antes, descricao: e.nome });
		}
		if (num > 0) return res.json({ message: `Motorista(s) ${id} removido(s).` });
		res.status(404).json({ message: `Motorista(s) ${id} não encontrado(s).` });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
