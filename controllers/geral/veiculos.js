const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const Veiculos = require('../../models/geral/veiculos');
const ObsVeiculo = require('../../models/geral/obs_veiculo');
const publico = require('../../databases/sq_publico');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosVeiculo = require('./veiculo_filtros');

// Parâmetros > Colaboradores > Configurar Permissões > Cadastros > Veículos > 006 - Cadastro
const PERMISSAO_NOVO = '006.02';
const PERMISSAO_ALTERAR = '006.03';
const PERMISSAO_EXCLUIR = '006.04';
const PERMISSAO_OBS_CONSULTAR = '006.06';
const PERMISSAO_OBS_EXCLUIR = '006.07';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Veículos &gt; 006 - Cadastro';

// Valores usados pelo SAX desktop
const COMBUSTIVEIS = ['GASOLINA', 'ÁLCOOL', 'DIESEL', 'BI-COMBUSTÍVEL', 'GNV', 'ELÉTRICO', 'OUTRO'];
const TIPOS_PROPRIETARIO = { 0: 'TAC agregado', 1: 'TAC independente', 2: 'Outros', 3: 'Próprio' };
const TIPOS_RODADO = { '01': 'Truck', '02': 'Toco', '03': 'Cavalo mecânico', '04': 'Van', '05': 'Utilitário', '06': 'Outros' };
const TIPOS_CARROCERIA = { '00': 'Não aplicável', '01': 'Aberta', '02': 'Fechada / baú', '03': 'Granelera', '04': 'Porta-contêiner', '05': 'Sider' };
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

const NOME_MARCA = Sequelize.literal('(SELECT ma.DESCRICAO FROM cad_marc ma WHERE ma.CODIGO = cad_veic.MARCA)');
const NOME_CLIENTE = Sequelize.literal('(SELECT c.NOME FROM cad_clie c WHERE c.CODIGO = cad_veic.CLIENTE)');
// "veiculo" e "cliente" são os nomes que o modal de busca antigo envia
const ORDENACOES = { codigo: 'codigo', placa: 'placa', frota: 'frota', ano: 'ano', marca: NOME_MARCA, veiculo: NOME_MARCA, cliente: NOME_CLIENTE };

const PUBLICO = bancoEmpresa.banco('publico');
const FINANCEIRO = bancoEmpresa.banco('financeiro');
// Onde o veículo é usado (sem chave estrangeira: o desktop grava 0 para "sem veículo"); conferido antes de excluir
const USOS = () => [
	{ nome: 'orçamentos e pedidos', sql: 'SELECT COUNT(*) qtd FROM cad_orca WHERE VEICULO = :codigo' },
	{ nome: 'notas fiscais', sql: 'SELECT (SELECT COUNT(*) FROM cad_nf WHERE VEICULO = :codigo) + (SELECT COUNT(*) FROM cad_nf_espelho WHERE VEICULO = :codigo) qtd' },
	{ nome: 'CT-e', sql: 'SELECT (SELECT COUNT(*) FROM cad_cte WHERE ID_VEICULO = :codigo) + (SELECT COUNT(*) FROM cad_cte_espelho WHERE ID_VEICULO = :codigo) qtd' },
	{ nome: 'expedições', sql: 'SELECT COUNT(*) qtd FROM expedicoes WHERE VEICULO = :codigo' },
	{ nome: 'mapas de carga', sql: 'SELECT COUNT(*) qtd FROM mapa_carga WHERE VEICULO = :codigo' },
	{ nome: 'pesagens', sql: 'SELECT COUNT(*) qtd FROM cad_pesagem WHERE VEICULO_ID = :codigo' },
	{ nome: 'solicitações de viagem', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.cad_solicitacao_viagem WHERE VEICULO_ID = :codigo` },
	{ nome: 'produtos', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.cad_prod WHERE VEICULO_ID = :codigo` },
	{ nome: 'observações', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.obs_vei WHERE VEICULO = :codigo` },
];

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'cad_veic',
	entidade: 'Veículo',
	rotulos: {
		placa: 'Placa', uf_placa: 'UF da placa', renavam: 'Renavam', ano: 'Ano', cor: 'Cor', combustivel: 'Combustível', frota: 'Frota',
		marca: 'Marca', modelo: 'Modelo', cliente: 'Cliente', transportadora: 'Transportadora', device_id: 'Dispositivo',
		tipo_veiculo: 'Tipo de veículo', tipo_proprietario: 'Tipo de proprietário', peso: 'Peso (kg)', tara: 'Tara (kg)',
		controle_revisao: 'Controle de revisão', observacoes: 'Observações', tipo_rodado: 'Tipo de rodado', tipo_carroceria: 'Tipo de carroceria',
		proprietario_id: 'Proprietário', proprietario_rntrc: 'RNTRC do proprietário', reboque_placa: 'Placa do reboque', reboque_uf: 'UF do reboque',
		reboque_renavam: 'Renavam do reboque', reboque_tipo_carroceria: 'Carroceria do reboque', reboque_capacidade: 'Capacidade do reboque (kg)',
		reboque_tara: 'Tara do reboque (kg)', reboque_proprietario_id: 'Proprietário do reboque', reboque_tipo_proprietario: 'Tipo de proprietário do reboque',
		reboque_proprietario_rntrc: 'RNTRC do proprietário do reboque', observacao_incluida: 'Observação incluída', observacao_excluida: 'Observação excluída',
	},
	ignorar: ['ult_atendimento', 'ult_km', 'ult_revisao', 'ult_km_rev', 'ultimo_horimetro', 'data_ultimo_horimetro'],
};

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const soAlfanumerico = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const soDigitos = (v) => String(v || '').replace(/\D/g, '');
// Placa antiga (ABC1234) ou Mercosul (ABC1D23), gravada como no desktop: "ABC-1D23"
const placaValida = (p) => /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(p);
const formatarPlaca = (p) => `${p.slice(0, 3)}-${p.slice(3)}`;
// Datas e anos de preenchimento do desktop ("0000-00-00", ano 1900) ficam vazios na tela
const dataValida = (d) => (d && /^\d{4}-\d{2}-\d{2}/.test(String(d)) && !String(d).startsWith('0000') ? String(d).slice(0, 10) : null);
const anoValido = (a) => (/^\d{4}$/.test(String(a || '')) && Number(a) > 1900 ? String(a) : '');

function hoje() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return { data: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, hora: `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` };
}

async function consultar(banco, sql, replacements) {
	return banco.query(sql, { replacements, type: QueryTypes.SELECT });
}

// Nomes dos vínculos (cliente, marca, modelo, fornecedores, tipo e dispositivo) de uma lista de veículos
async function vinculos(veiculos) {
	const codigos = (campo) => [...new Set(veiculos.map((v) => Number(v[campo])).filter((c) => c > 0))];
	const mapa = (linhas) => new Map(linhas.map((l) => [Number(l.codigo), l]));
	const fornecedores = [...new Set([...codigos('transportadora'), ...codigos('proprietario_id'), ...codigos('reboque_proprietario_id')])];
	const [clientes, marcas, modelos, forn, tipos, devices] = await Promise.all([
		codigos('cliente').length ? consultar(publico, 'SELECT CODIGO codigo, NOME nome, APELIDO apelido, CIDADE cidade, ESTADO estado FROM cad_clie WHERE CODIGO IN (:c)', { c: codigos('cliente') }) : [],
		codigos('marca').length ? consultar(publico, 'SELECT CODIGO codigo, DESCRICAO descricao FROM cad_marc WHERE CODIGO IN (:c)', { c: codigos('marca') }) : [],
		codigos('modelo').length ? consultar(publico, 'SELECT CODIGO codigo, DESCRICAO descricao, MARCA marca FROM cad_mode WHERE CODIGO IN (:c)', { c: codigos('modelo') }) : [],
		fornecedores.length ? consultar(publico, 'SELECT CODIGO codigo, RAZAO_SOCIAL razao_social, NOME_FANTASIA nome_fantasia, CNPJ cnpj, CIDADE cidade, ESTADO estado FROM cad_forn WHERE CODIGO IN (:c)', { c: fornecedores }) : [],
		codigos('tipo_veiculo').length ? consultar(publico, 'SELECT ID codigo, DESCRICAO descricao FROM cad_tipoveiculo WHERE ID IN (:c)', { c: codigos('tipo_veiculo') }) : [],
		codigos('device_id').length ? consultar(principal, 'SELECT ID codigo, DESCRICAO descricao, IMEI imei FROM device WHERE ID IN (:c)', { c: codigos('device_id') }) : [],
	]);
	return { clientes: mapa(clientes), marcas: mapa(marcas), modelos: mapa(modelos), forn: mapa(forn), tipos: mapa(tipos), devices: mapa(devices) };
}

// Veículo como as telas recebem. marca, modelo e cliente sempre são objetos (o modal de busca antigo lê .descricao/.nome)
function paraTela(veiculo, v) {
	const d = { ...veiculo.get({ plain: true }) };
	const fornecedor = (codigo) => v.forn.get(Number(codigo)) || null;
	d.marca_id = Number(d.marca) || 0;
	d.modelo_id = Number(d.modelo) || 0;
	d.cliente_id = Number(d.cliente) || 0;
	d.transportadora_id = Number(d.transportadora) || 0;
	d.marca = v.marcas.get(d.marca_id) || { codigo: d.marca_id || '', descricao: '' };
	d.modelo = v.modelos.get(d.modelo_id) || { codigo: d.modelo_id || '', descricao: '' };
	d.cliente = v.clientes.get(d.cliente_id) || { codigo: d.cliente_id || '', nome: '' };
	d.transportadora = fornecedor(d.transportadora_id);
	d.proprietario = fornecedor(d.proprietario_id);
	d.reboque_proprietario = fornecedor(d.reboque_proprietario_id);
	d.tipo_veiculo_dados = v.tipos.get(Number(d.tipo_veiculo)) || null;
	d.dispositivo = v.devices.get(Number(d.device_id)) || null;
	d.ano = anoValido(d.ano);
	d.renavam = d.renavam === '0' ? '' : d.renavam;
	for (const campo of ['data_cadastro', 'ult_atendimento', 'ult_revisao', 'data_ultimo_horimetro']) d[campo] = dataValida(d[campo]);
	return d;
}

// Registro no formato do log: vínculos e códigos pelo nome
function paraLog(veiculo, v) {
	if (!veiculo) return null;
	const d = { ...veiculo.get({ plain: true }) };
	const nome = (mapa, codigo, campo) => { const r = mapa.get(Number(codigo)); return r ? `${r[campo] || ''} (${codigo})` : (Number(codigo) ? String(codigo) : ''); };
	const fornecedor = (codigo) => { const f = v.forn.get(Number(codigo)); return f ? `${f.nome_fantasia || f.razao_social} (${codigo})` : (Number(codigo) ? String(codigo) : ''); };
	d.marca = nome(v.marcas, d.marca, 'descricao');
	d.modelo = nome(v.modelos, d.modelo, 'descricao');
	d.cliente = nome(v.clientes, d.cliente, 'nome');
	d.transportadora = fornecedor(d.transportadora);
	d.proprietario_id = fornecedor(d.proprietario_id);
	d.reboque_proprietario_id = fornecedor(d.reboque_proprietario_id);
	d.device_id = nome(v.devices, d.device_id, 'descricao');
	d.tipo_proprietario = TIPOS_PROPRIETARIO[d.tipo_proprietario] || '';
	d.tipo_rodado = TIPOS_RODADO[d.tipo_rodado] || '';
	d.tipo_carroceria = TIPOS_CARROCERIA[d.tipo_carroceria] === 'Não aplicável' ? '' : (TIPOS_CARROCERIA[d.tipo_carroceria] || '');
	d.reboque_tipo_carroceria = TIPOS_CARROCERIA[d.reboque_tipo_carroceria] === 'Não aplicável' ? '' : (TIPOS_CARROCERIA[d.reboque_tipo_carroceria] || '');
	d.reboque_tipo_proprietario = d.reboque_placa ? (TIPOS_PROPRIETARIO[d.reboque_tipo_proprietario] || '') : '';
	d.cor = '#' + [Number(d.cor) & 0xFF, (Number(d.cor) >> 8) & 0xFF, (Number(d.cor) >> 16) & 0xFF].map((c) => c.toString(16).padStart(2, '0')).join('');
	d.ano = anoValido(d.ano);
	d.renavam = d.renavam === '0' ? '' : d.renavam;
	return d;
}

async function existe(banco, tabela, campo, codigo) {
	const [linha] = await consultar(banco, `SELECT COUNT(*) qtd FROM ${tabela} WHERE ${campo} = :codigo`, { codigo });
	return Number(linha.qtd) > 0;
}

// Monta os dados gravados a partir do corpo; devolve os problemas encontrados
async function montarDados(body, criando, atual = null) {
	const dados = {};
	const problemas = [];
	const informado = (campo) => criando || body[campo] !== undefined;
	const inteiro = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
	const decimal = (campo, rotulo) => {
		if (!informado(campo)) return;
		const valor = body[campo] === '' || body[campo] === null || body[campo] === undefined ? 0 : Number(String(body[campo]).replace(',', '.'));
		if (!Number.isFinite(valor) || valor < 0 || valor > 99999999) problemas.push(`${rotulo} inválido`);
		else dados[campo] = valor;
	};

	if (informado('placa')) {
		const placa = soAlfanumerico(body.placa);
		if (!placaValida(placa)) problemas.push('Placa inválida (formato ABC1234 ou ABC1D23)');
		else {
			dados.placa = formatarPlaca(placa);
			const where = [Sequelize.where(Sequelize.fn('REPLACE', Sequelize.col('PLACA'), '-', ''), placa)];
			if (atual) where.push({ codigo: { [Op.ne]: atual } });
			if (await Veiculos.count({ where: { [Op.and]: where } })) problemas.push('Já existe um veículo com esta placa');
		}
	}
	if (informado('uf_placa')) {
		dados.uf_placa = String(body.uf_placa || '').toUpperCase();
		if (dados.uf_placa && !UFS.includes(dados.uf_placa)) problemas.push('UF da placa inválida');
	}
	if (informado('renavam')) {
		dados.renavam = soDigitos(body.renavam);
		if (dados.renavam.length > 11) problemas.push('Renavam deve ter até 11 dígitos');
	}
	if (informado('ano')) {
		dados.ano = String(body.ano || '').trim();
		const limite = new Date().getFullYear() + 1;
		if (dados.ano && (!/^\d{4}$/.test(dados.ano) || Number(dados.ano) < 1950 || Number(dados.ano) > limite)) problemas.push(`Ano inválido (de 1950 a ${limite})`);
	}
	if (informado('cor')) {
		dados.cor = Number(body.cor) || 0;
		if (!Number.isInteger(dados.cor) || dados.cor < 0 || dados.cor > 0xFFFFFF) problemas.push('Cor inválida');
	}
	if (informado('combustivel')) {
		dados.combustivel = String(body.combustivel || 'OUTRO').toUpperCase();
		// Valor antigo gravado por outra tela continua aceito enquanto não for trocado
		if (!COMBUSTIVEIS.includes(dados.combustivel) && !(atual && dados.combustivel === body._combustivel_atual)) problemas.push('Combustível inválido');
	}
	if (informado('frota')) {
		dados.frota = String(body.frota || '').trim();
		if (dados.frota.length > 10) problemas.push('A frota deve ter até 10 caracteres');
	}
	if (informado('observacoes')) {
		dados.observacoes = String(body.observacoes || '').trim();
		if (dados.observacoes.length > 255) problemas.push('As observações devem ter até 255 caracteres');
	}

	// Marca e modelo: obrigatórios e coerentes (o modelo precisa ser da marca escolhida)
	const marcaInf = body.marca_id !== undefined ? body.marca_id : body.marca;
	const modeloInf = body.modelo_id !== undefined ? body.modelo_id : body.modelo;
	if (criando || marcaInf !== undefined) {
		dados.marca = inteiro(marcaInf);
		if (!dados.marca) problemas.push('Informe a marca');
		else if (!(await existe(publico, 'cad_marc', 'CODIGO', dados.marca))) problemas.push('Marca não encontrada');
	}
	if (criando || modeloInf !== undefined) {
		dados.modelo = inteiro(modeloInf);
		if (!dados.modelo) problemas.push('Informe o modelo');
		else {
			const [modelo] = await consultar(publico, 'SELECT MARCA marca FROM cad_mode WHERE CODIGO = :codigo', { codigo: dados.modelo });
			const marca = dados.marca !== undefined ? dados.marca : (body._marca_atual || 0);
			if (!modelo) problemas.push('Modelo não encontrado');
			else if (marca && Number(modelo.marca) !== Number(marca)) problemas.push('O modelo escolhido não é da marca informada');
		}
	}

	// Vínculos opcionais: 0 = sem vínculo
	const vinculo = async (campo, chaveBody, banco, tabela, coluna, rotulo) => {
		const valor = body[chaveBody] !== undefined ? body[chaveBody] : body[campo];
		if (!criando && valor === undefined) return;
		dados[campo] = inteiro(valor);
		if (dados[campo] && !(await existe(banco, tabela, coluna, dados[campo]))) problemas.push(`${rotulo} não encontrado`);
	};
	await vinculo('cliente', 'cliente_id', publico, 'cad_clie', 'CODIGO', 'Cliente');
	await vinculo('transportadora', 'transportadora_id', publico, 'cad_forn', 'CODIGO', 'Transportadora');
	await vinculo('device_id', 'device_id', principal, 'device', 'ID', 'Dispositivo');
	await vinculo('tipo_veiculo', 'tipo_veiculo', publico, 'cad_tipoveiculo', 'ID', 'Tipo de veículo');
	await vinculo('proprietario_id', 'proprietario_id', publico, 'cad_forn', 'CODIGO', 'Proprietário');
	await vinculo('reboque_proprietario_id', 'reboque_proprietario_id', publico, 'cad_forn', 'CODIGO', 'Proprietário do reboque');

	if (informado('tipo_proprietario')) {
		// Padrão do banco: 0 (TAC agregado)
		dados.tipo_proprietario = body.tipo_proprietario === undefined || body.tipo_proprietario === '' ? 0 : Number(body.tipo_proprietario);
		if (!(dados.tipo_proprietario in TIPOS_PROPRIETARIO)) problemas.push('Tipo de proprietário inválido');
	}
	decimal('peso', 'Peso');
	decimal('tara', 'Tara');
	if (informado('controle_revisao')) {
		dados.controle_revisao = body.controle_revisao === 'HORAS' ? 'HORAS' : 'QUILOMETROS';
	}

	// Transporte (CT-e / MDF-e)
	if (informado('tipo_rodado')) {
		dados.tipo_rodado = String(body.tipo_rodado || '06');
		if (!TIPOS_RODADO[dados.tipo_rodado]) problemas.push('Tipo de rodado inválido');
	}
	if (informado('tipo_carroceria')) {
		dados.tipo_carroceria = String(body.tipo_carroceria || '00');
		if (!TIPOS_CARROCERIA[dados.tipo_carroceria]) problemas.push('Tipo de carroceria inválido');
	}
	if (informado('proprietario_rntrc')) {
		dados.proprietario_rntrc = soDigitos(body.proprietario_rntrc);
		if (dados.proprietario_rntrc.length > 8) problemas.push('RNTRC do proprietário deve ter até 8 dígitos');
	}
	if (informado('reboque_placa')) {
		const placa = soAlfanumerico(body.reboque_placa);
		if (placa && !placaValida(placa)) problemas.push('Placa do reboque inválida');
		dados.reboque_placa = placa ? formatarPlaca(placa) : '';
	}
	if (informado('reboque_uf')) {
		dados.reboque_uf = String(body.reboque_uf || '').toUpperCase();
		if (dados.reboque_uf && !UFS.includes(dados.reboque_uf)) problemas.push('UF do reboque inválida');
	}
	if (informado('reboque_renavam')) {
		dados.reboque_renavam = soDigitos(body.reboque_renavam);
		if (dados.reboque_renavam.length > 11) problemas.push('Renavam do reboque deve ter até 11 dígitos');
	}
	if (informado('reboque_tipo_carroceria')) {
		dados.reboque_tipo_carroceria = String(body.reboque_tipo_carroceria || '00');
		if (!TIPOS_CARROCERIA[dados.reboque_tipo_carroceria]) problemas.push('Carroceria do reboque inválida');
	}
	decimal('reboque_capacidade', 'Capacidade do reboque');
	decimal('reboque_tara', 'Tara do reboque');
	if (informado('reboque_tipo_proprietario')) {
		dados.reboque_tipo_proprietario = String(body.reboque_tipo_proprietario ?? '1');
		if (!['0', '1', '2'].includes(dados.reboque_tipo_proprietario)) problemas.push('Tipo de proprietário do reboque inválido');
	}
	if (informado('reboque_proprietario_rntrc')) {
		dados.reboque_proprietario_rntrc = soDigitos(body.reboque_proprietario_rntrc);
		if (dados.reboque_proprietario_rntrc.length > 8) problemas.push('RNTRC do proprietário do reboque deve ter até 8 dígitos');
	}

	return { dados, problemas };
}

/** GET /veiculos/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosVeiculo.catalogo(req, res);

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		if (texto) {
			const placa = soAlfanumerico(texto);
			const busca = [
				{ frota: { [Op.like]: `%${texto}%` } },
				Sequelize.where(NOME_CLIENTE, { [Op.like]: `%${texto}%` }),
				Sequelize.where(Sequelize.literal('(SELECT mo.DESCRICAO FROM cad_mode mo WHERE mo.CODIGO = cad_veic.MODELO)'), { [Op.like]: `%${texto}%` }),
			];
			if (placa) busca.push(Sequelize.where(Sequelize.fn('REPLACE', Sequelize.col('PLACA'), '-', ''), { [Op.like]: `%${placa}%` }));
			if (/^\d+$/.test(texto)) busca.push({ codigo: Number(helper.verificarDecodificarPk(texto)) });
			where.push({ [Op.or]: busca });
		}
		const marca = Number(helper.verificarDecodificarPk(q.marca_id || '')) || 0;
		if (marca) where.push({ marca });
		const cliente = Number(helper.verificarDecodificarPk(q.cliente_id || q.cliente || '')) || 0;
		if (cliente) where.push({ cliente });
		if (q.combustivel) where.push({ combustivel: String(q.combustivel) });
		if (q.data_inicial) where.push({ data_cadastro: { [Op.gte]: q.data_inicial } });
		if (q.data_final) where.push({ data_cadastro: { [Op.lte]: q.data_final } });
		// Filtro avançado (JSON, catálogo em controllers/geral/veiculo_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtrosVeiculo.campos(), { permitido: await filtrosVeiculo.permitido(req) });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => publico.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		if (q.somente_total === '1') return res.json({ total: await Veiculos.count({ where: { [Op.and]: where } }) });
		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = filtrosVeiculo.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];

		let order = [['placa', 'ASC']];
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) {
				order = [[ORDENACOES[pedida.campo], direcao], ['placa', 'ASC']];
			} else if (pedida && extras.includes(pedida.campo)) {
				order = [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['placa', 'ASC']];
			}
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const condicao = { where: { [Op.and]: where }, order };
		if (extras.length) condicao.attributes = { include: extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`]) };
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await Veiculos.count({ where: condicao.where });
		const lista = await Veiculos.findAll(condicao);
		const v = await vinculos(lista.map((x) => x.get({ plain: true })));
		res.json({ total, data: lista.map((x) => paraTela(x, v)) });
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: erro.message || 'Erro ao consultar veículos.' });
	}
}

module.exports.read = async function (req, res) {
	try {
		const veiculo = await Veiculos.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) } });
		if (!veiculo) return res.status(404).json({ message: 'Veículo não encontrado.' });
		const v = await vinculos([veiculo.get({ plain: true })]);
		res.json(paraTela(veiculo, v));
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: erro.message || 'Erro ao consultar o veículo.' });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar veículos', 'Novo (006.02)');

	try {
		const { dados, problemas } = await montarDados(req.body || {}, true);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		dados.data_cadastro = hoje().data;
		const veiculo = await Veiculos.create(dados);
		const v = await vinculos([veiculo.get({ plain: true })]);
		await auditoria.registrar(req, { ...LOG, registroId: veiculo.get('codigo'), acao: 'I', depois: paraLog(veiculo, v), descricao: veiculo.placa });
		res.json(paraTela(veiculo, v));
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: erro.message || 'Erro ao cadastrar o veículo.' });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar veículos', 'Alterar (006.03)');

	const id = req.params.id;
	try {
		const codigo = Number(helper.verificarDecodificarPk(id));
		const veiculo = await Veiculos.findOne({ where: { codigo } });
		if (!veiculo) return res.status(404).json({ message: `Veículo ${id} não encontrado.` });

		const body = { ...(req.body || {}), _combustivel_atual: veiculo.combustivel, _marca_atual: Number(veiculo.getDataValue('marca')) };
		const { dados, problemas } = await montarDados(body, false, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const vAntes = await vinculos([veiculo.get({ plain: true })]);
		const antes = paraLog(veiculo, vAntes);
		await veiculo.update(dados);
		const v = await vinculos([veiculo.get({ plain: true })]);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois: paraLog(veiculo, v), descricao: veiculo.placa });
		res.json(paraTela(veiculo, v));
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: erro.message || 'Erro ao alterar o veículo.' });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir veículos', 'Excluir (006.04)');

	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)));

	try {
		const emUso = [];
		for (const codigo of codigos) {
			const usos = [];
			for (const uso of USOS()) {
				try {
					const [linha] = await consultar(principal, uso.sql, { codigo });
					if (linha && Number(linha.qtd) > 0) usos.push(`${uso.nome} (${linha.qtd})`);
				} catch (erro) {
					// Tabela que não existe neste cliente: não há uso a conferir
					if (!/ER_NO_SUCH_TABLE|ER_BAD_FIELD_ERROR/.test(erro && erro.original ? erro.original.code : '')) throw erro;
				}
			}
			if (usos.length) emUso.push(`Veículo ${codigo}: ${usos.join(', ')}`);
		}
		if (emUso.length) return res.status(409).json({ message: `Veículo em uso não pode ser excluído. ${emUso.join('; ')}` });

		const excluidos = await Veiculos.findAll({ where: { codigo: { [Op.in]: codigos } } });
		const v = await vinculos(excluidos.map((x) => x.get({ plain: true })));
		const logs = excluidos.map((x) => ({ codigo: x.get('codigo'), antes: paraLog(x, v), placa: x.placa }));

		// Os vínculos com motoristas saem junto (chave estrangeira com cascata em quem rodou o script de motoristas)
		await principal.query('DELETE FROM motorista_veiculo WHERE VEICULO_ID IN (:codigos)', { replacements: { codigos } });
		const num = await Veiculos.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const l of logs) await auditoria.registrar(req, { ...LOG, registroId: l.codigo, acao: 'E', antes: l.antes, descricao: l.placa });

		if (num > 0) return res.json({ message: `Veículo(s) ${id} removido(s).` });
		res.status(404).json({ message: `Veículo(s) ${id} não encontrado(s).` });
	} catch (erro) {
		if (erro && erro.name === 'SequelizeForeignKeyConstraintError') {
			return res.status(409).json({ message: 'Veículo em uso em outro cadastro do SAX; não pode ser excluído.' });
		}
		console.log(erro);
		res.status(500).json({ message: erro.message || 'Erro ao excluir veículos.' });
	}
}

// Observações do veículo (obs_vei): consultar 006.06, incluir com Alterar 006.03, excluir 006.07
module.exports.observacoes = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_OBS_CONSULTAR, req.userId)) return semPermissao(res, 'consultar observações de veículos', 'Consultar observações (006.06)');
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id));
		const linhas = await consultar(publico,
			`SELECT o.CODIGO codigo, o.OBSERVACAO observacao, DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d') data, TIME_FORMAT(o.HORA_CADASTRO, '%H:%i') hora,
			        o.CONTADOR_VEICULO contador, o.USUARIO usuario_id, u.APELIDO usuario
			   FROM obs_vei o LEFT JOIN cad_vend u ON u.CODIGO = o.USUARIO
			  WHERE o.VEICULO = :codigo
			  ORDER BY o.DATA_CADASTRO DESC, o.HORA_CADASTRO DESC, o.CODIGO DESC`, { codigo });
		res.json({ total: linhas.length, data: linhas });
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: erro.message || 'Erro ao consultar as observações.' });
	}
}

module.exports.incluirObservacao = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'incluir observações em veículos', 'Alterar (006.03)');
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id));
		const veiculo = await Veiculos.findOne({ where: { codigo } });
		if (!veiculo) return res.status(404).json({ message: 'Veículo não encontrado.' });
		const observacao = String((req.body || {}).observacao || '').trim();
		if (!observacao) return res.status(422).json({ message: 'Escreva a observação' });
		if (observacao.length > 255) return res.status(422).json({ message: 'A observação deve ter até 255 caracteres' });

		const { data, hora } = hoje();
		const obs = await ObsVeiculo.create({ veiculo: codigo, usuario: parseInt(req.userId, 10) || 0, data_cadastro: data, hora_cadastro: hora, observacao });
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { observacao_incluida: '' }, depois: { observacao_incluida: observacao }, descricao: veiculo.placa });
		res.json({ codigo: obs.codigo, observacao, data, hora: hora.slice(0, 5) });
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: erro.message || 'Erro ao incluir a observação.' });
	}
}

module.exports.excluirObservacao = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_OBS_EXCLUIR, req.userId)) return semPermissao(res, 'excluir observações de veículos', 'Excluir observações (006.07)');
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id));
		const obs = await ObsVeiculo.findOne({ where: { codigo: Number(req.params.obs), veiculo: codigo } });
		if (!obs) return res.status(404).json({ message: 'Observação não encontrada.' });
		const veiculo = await Veiculos.findOne({ where: { codigo } });
		await obs.destroy();
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { observacao_excluida: obs.observacao }, depois: { observacao_excluida: '' }, descricao: veiculo ? veiculo.placa : '' });
		res.json({ message: 'Observação excluída.' });
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: erro.message || 'Erro ao excluir a observação.' });
	}
}

const dataIsoVeiculo = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};

/**
 * GET /veiculos/:id/resumo — prévia da listagem: identificação, cliente dono, quilometragem/horímetro, último
 * atendimento e revisão, as últimas observações (006.06) e as ordens de serviço do veículo.
 */
module.exports.resumo = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [v] = await consultar(publico, `
			SELECT v.CODIGO codigo, TRIM(v.PLACA) placa, TRIM(v.UF_PLACA) uf_placa, TRIM(ma.DESCRICAO) marca, TRIM(mo.DESCRICAO) modelo, v.ANO ano, TRIM(v.COR) cor,
			       TRIM(v.FROTA) frota, TRIM(v.RENAVAN) renavam, TRIM(v.COMBUSTIVEL) combustivel, v.CONTROLA_MANUTENCAO controla,
			       v.CLIENTE cliente_id, TRIM(COALESCE(NULLIF(TRIM(c.APELIDO), ''), c.NOME)) cliente, TRIM(c.CELULAR) cliente_celular, TRIM(c.TELEFONE_COM) cliente_telefone,
			       v.ULT_ATENDIMENTO ult_atendimento, v.ULT_KM ult_km, v.ULT_REVISAO ult_revisao, v.ULT_KM_REV ult_km_rev,
			       v.ULTIMO_HORIMETRO horimetro, v.DATA_ULTIMO_HORIMETRO data_horimetro, TRIM(m.APELIDO) ult_mecanico, TRIM(v.OBSERVACOES) observacoes, v.DATA_CADASTRO data_cadastro
			  FROM cad_veic v
			  LEFT JOIN cad_marc ma ON ma.CODIGO = v.MARCA
			  LEFT JOIN cad_mode mo ON mo.CODIGO = v.MODELO
			  LEFT JOIN cad_clie c ON c.CODIGO = v.CLIENTE AND v.CLIENTE > 0
			  LEFT JOIN cad_vend m ON m.CODIGO = v.ULT_MECANICO AND v.ULT_MECANICO > 0
			 WHERE v.CODIGO = :codigo`, { codigo });
		if (!v) return res.status(404).json({ message: 'Veículo não encontrado.' });

		const verObs = req.supervisor === 'S' || await helper.verificarPermissao(PERMISSAO_OBS_CONSULTAR, req.userId);
		const [obs, [os]] = await Promise.all([
			verObs ? consultar(publico, `SELECT TRIM(o.OBSERVACAO) observacao, o.DATA_CADASTRO data, TRIM(u.APELIDO) usuario FROM obs_vei o LEFT JOIN cad_vend u ON u.CODIGO = o.USUARIO
				WHERE o.VEICULO = :codigo ORDER BY o.DATA_CADASTRO DESC, o.HORA_CADASTRO DESC LIMIT 3`, { codigo }) : [],
			consultar(publico, `SELECT COUNT(*) total, SUM(STATUS <> 'FINALIZADO') abertas, MAX(DATA_ORDEM) ultima FROM ordem_servico WHERE EQUIPAMENTO_ID = :codigo`, { codigo }).catch(() => [{}]),
		]);
		res.json({
			...v, codigo: helper.verificarCodificarPk(v.codigo), cliente_id: helper.verificarCodificarPk(v.cliente_id),
			ult_atendimento: dataIsoVeiculo(v.ult_atendimento), ult_revisao: dataIsoVeiculo(v.ult_revisao), data_horimetro: dataIsoVeiculo(v.data_horimetro),
			data_cadastro: dataIsoVeiculo(v.data_cadastro), ult_km: Number(v.ult_km) || 0, ult_km_rev: Number(v.ult_km_rev) || 0, horimetro: Number(v.horimetro) || 0,
			observacoes_recentes: verObs ? obs.map((o) => ({ observacao: o.observacao || '', data: dataIsoVeiculo(o.data), usuario: o.usuario || '' }))
				: { bloqueado: true, mensagem: `Você não tem permissão para consultar observações de veículos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar Consultar observações (006.06)</small>` },
			ordens: { total: Number(os && os.total) || 0, abertas: Number(os && os.abertas) || 0, ultima: dataIsoVeiculo(os && os.ultima) },
		});
	} catch (erro) {
		console.error('Resumo do veículo:', erro);
		res.status(500).json({ message: 'Erro ao montar o resumo do veículo.' });
	}
};

/** GET /veiculos/:id/ordens_servico — ordens de serviço do veículo (ordem_servico do desktop, ordemServico.pas), com os itens. */
module.exports.ordensServico = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const [[tot], linhas] = await Promise.all([
			consultar(publico, 'SELECT COUNT(*) total FROM ordem_servico WHERE EQUIPAMENTO_ID = :codigo', { codigo }),
			consultar(publico, `SELECT os.ID id, os.DATA_ORDEM data, os.DATA_SERVICO data_servico, os.DATA_EXECUCAO data_execucao, os.STATUS status,
				os.KM_EQUIPAMENTO km, os.HR_EQUIPAMENTO horimetro, TRIM(os.OBSERVACOES) observacoes,
				os.ID itens
				FROM ordem_servico os WHERE os.EQUIPAMENTO_ID = :codigo ORDER BY os.DATA_ORDEM DESC, os.ID DESC LIMIT :limit OFFSET :offset`, { codigo, limit, offset }),
		]);
		// Itens das ordens (produtos e serviços) montados à parte: as tabelas têm collations diferentes
		const ids = linhas.map((l) => l.id);
		const itens = ids.length ? await consultar(publico, `SELECT i.ORDEM_SERVICO_ID os, TRIM(p.DESCRICAO) produto, TRIM(s.APLICACAO) servico, i.QUANTIDADE quantidade
			FROM ordem_servico_item i LEFT JOIN cad_prod p ON p.CODIGO = i.PRODUTO_ID AND i.PRODUTO_ID > 0
			LEFT JOIN cad_serv s ON s.CODIGO = i.SERVICO_ID AND i.SERVICO_ID > 0 WHERE i.ORDEM_SERVICO_ID IN (:ids) ORDER BY i.ID`, { ids }) : [];
		const textoItens = (id) => itens.filter((i) => i.os === id).map((i) => `${i.produto || i.servico || 'Item'} (${Number(i.quantidade || 0).toLocaleString('pt-BR')})`).join('; ');
		res.json({
			total: Number(tot.total) || 0,
			data: linhas.map((l) => ({ ...l, itens: textoItens(l.id), data: dataIsoVeiculo(l.data), data_servico: dataIsoVeiculo(l.data_servico), data_execucao: dataIsoVeiculo(l.data_execucao), km: Number(l.km) || 0, horimetro: Number(l.horimetro) || 0 })),
		});
	} catch (erro) {
		console.error('Ordens de serviço do veículo:', erro);
		res.status(500).json({ message: 'Erro ao consultar as ordens de serviço do veículo.' });
	}
};
