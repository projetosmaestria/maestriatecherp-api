const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Veículos (controllers/geral/veiculos.js).
 * A listagem usa o Sequelize sobre cad_veic (apelido "cad_veic"); as subconsultas usam cad_veic.CODIGO.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

const CONTROLES = { QUILOMETROS: 'Por quilometragem', HORAS: 'Por horas (horímetro)' };
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const textoSql = (coluna) => `NULLIF(TRIM(${coluna}), '')`;
const nomeFornecedor = (coluna) => `(SELECT COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)) FROM cad_forn f WHERE f.CODIGO = ${coluna} AND ${coluna} > 0)`;
// Orçamentos/pedidos são movimento de uma empresa: só contam os das empresas liberadas ao usuário (filiais = condição
// de utils/filiais_usuario.js sobre o.FILIAL, montada pela listagem)
const PEDIDOS = (filiais = '') => `(SELECT COUNT(*) FROM ${P()}_principal.cad_orca o WHERE o.VEICULO = cad_veic.CODIGO${filiais})`;
// Ordens de serviço do veículo ("Mais ações" > Ordens de serviço); não pertencem a uma empresa
const ORDENS = (situacao) => `(SELECT COUNT(*) FROM ordem_servico os WHERE os.EQUIPAMENTO_ID = cad_veic.CODIGO${situacao ? ` AND os.STATUS ${situacao}` : ''})`;
const RODADOS = { '01': 'Truck', '02': 'Toco', '03': 'Cavalo mecânico', '04': 'Van', '05': 'Utilitário', '06': 'Outros' };
const CARROCERIAS = { '00': 'Não aplicável', '01': 'Aberta', '02': 'Fechada / baú', '03': 'Granelera', '04': 'Porta-contêiner', '05': 'Sider' };
const casoSql = (coluna, mapa) => `(CASE ${coluna} ${Object.entries(mapa).map(([k, v]) => `WHEN '${k}' THEN '${v}'`).join(' ')} END)`;

/** Campos do filtro avançado. filiais: condição das empresas liberadas para a contagem de pedidos (ver PEDIDOS). */
function campos(filiais = '') {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cad_veic.CODIGO' },
		placa: { rotulo: 'Placa', grupo: 'Identificação', tipo: 'texto', sql: "REPLACE(cad_veic.PLACA, '-', '')", ajuda: 'Sem o hífen (ex.: ABC1D23).' },
		uf_placa: { rotulo: 'UF da placa', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'cad_veic.UF_PLACA' },
		marca: { rotulo: 'Marca', grupo: 'Identificação', tipo: 'lista', sql: 'cad_veic.MARCA', semValor: '(cad_veic.MARCA = 0)' },
		modelo: { rotulo: 'Modelo', grupo: 'Identificação', tipo: 'texto', sql: '(SELECT mo.DESCRICAO FROM cad_mode mo WHERE mo.CODIGO = cad_veic.MODELO)' },
		ano: { rotulo: 'Ano', grupo: 'Identificação', tipo: 'numero', sql: "CAST(NULLIF(TRIM(cad_veic.ANO), '') AS UNSIGNED)" },
		combustivel: { rotulo: 'Combustível', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'cad_veic.COMBUSTIVEL' },
		renavam: { rotulo: 'Renavam', grupo: 'Identificação', tipo: 'texto', sql: 'cad_veic.RENAVAN' },
		frota: { rotulo: 'Frota', grupo: 'Identificação', tipo: 'texto', sql: 'cad_veic.FROTA' },
		tipo_veiculo: { rotulo: 'Tipo de veículo', grupo: 'Identificação', tipo: 'lista', sql: 'cad_veic.TIPO_VEICULO_ID', semValor: '(COALESCE(cad_veic.TIPO_VEICULO_ID, 0) = 0)' },

		// Vínculos (o desktop grava 0 para "sem vínculo")
		cliente: { rotulo: 'Cliente', grupo: 'Vínculos', tipo: 'lista', sql: 'cad_veic.CLIENTE', semValor: '(cad_veic.CLIENTE = 0)', busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' } },
		transportadora: { rotulo: 'Transportadora', grupo: 'Vínculos', tipo: 'lista', sql: 'cad_veic.TRANSPORTADORA', semValor: '(cad_veic.TRANSPORTADORA = 0)', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar transportadora' } },
		proprietario: { rotulo: 'Proprietário (CT-e/MDF-e)', grupo: 'Vínculos', tipo: 'lista', sql: 'cad_veic.VEICULO_PROPRIETARIO_ID', semValor: '(COALESCE(cad_veic.VEICULO_PROPRIETARIO_ID, 0) = 0)', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar proprietário' } },

		// Manutenção e uso
		controle_revisao: { rotulo: 'Controle de manutenção', grupo: 'Manutenção e uso', tipo: 'lista', valorTexto: true, sql: 'cad_veic.CONTROLA_MANUTENCAO' },
		ult_atendimento: { rotulo: 'Último atendimento', grupo: 'Manutenção e uso', tipo: 'data', sql: 'cad_veic.ULT_ATENDIMENTO' },
		ult_km: { rotulo: 'Último km', grupo: 'Manutenção e uso', tipo: 'numero', sql: 'cad_veic.ULT_KM' },
		ult_revisao: { rotulo: 'Última revisão', grupo: 'Manutenção e uso', tipo: 'data', sql: 'cad_veic.ULT_REVISAO' },
		ult_horimetro: { rotulo: 'Último horímetro', grupo: 'Manutenção e uso', tipo: 'numero', sql: 'cad_veic.ULTIMO_HORIMETRO' },
		pedidos: { rotulo: 'Orçamentos/pedidos com o veículo', grupo: 'Manutenção e uso', tipo: 'numero', get sql() { return PEDIDOS(filiais); } },
		ordens_servico: { rotulo: 'Ordens de serviço', grupo: 'Manutenção e uso', tipo: 'numero', sql: ORDENS('') },
		ordens_abertas: { rotulo: 'Ordens de serviço não finalizadas', grupo: 'Manutenção e uso', tipo: 'numero', sql: ORDENS("<> 'FINALIZADO'") },

		// Transporte
		peso: { rotulo: 'Capacidade (kg)', grupo: 'Transporte', tipo: 'numero', sql: 'cad_veic.PESO' },
		tara: { rotulo: 'Tara (kg)', grupo: 'Transporte', tipo: 'numero', sql: 'cad_veic.TARA' },
		reboque_placa: { rotulo: 'Placa do reboque', grupo: 'Transporte', tipo: 'texto', sql: "REPLACE(cad_veic.REBOQUE_PLACA, '-', '')" },
		tipo_rodado: { rotulo: 'Tipo de rodado', grupo: 'Transporte', tipo: 'lista', valorTexto: true, sql: 'cad_veic.INFO_RODO_TIPO_RODADO' },
		tipo_carroceria: { rotulo: 'Tipo de carroceria', grupo: 'Transporte', tipo: 'lista', valorTexto: true, sql: 'cad_veic.INFO_RODO_TIPO_CARROCERIA' },

		// Datas e observações
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas e observações', tipo: 'data', sql: 'cad_veic.DATA_CADASTRO' },
		observacoes: { rotulo: 'Observações', grupo: 'Datas e observações', tipo: 'texto', sql: 'cad_veic.OBSERVACOES' },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front): placa,
 * veiculo (marca/modelo), cliente, combustivel e cor.
 */
function colunas(filiais = '') {
	return {
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cad_veic.CODIGO', ordem: 'codigo' },
		placa: { rotulo: 'Placa', grupo: 'Identificação', tipo: 'placa', fixa: true, padrao: true, dado: 'placa', ordem: 'placa' },
		veiculo: { rotulo: 'Marca / modelo', grupo: 'Identificação', tipo: 'veiculo', padrao: true, dado: 'modelo', ordem: 'marca' },
		ano: { rotulo: 'Ano', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'ano', ordem: 'ano' },
		cliente: { rotulo: 'Cliente', grupo: 'Vínculos', tipo: 'cliente', padrao: true, dado: 'cliente', ordem: 'cliente' },
		frota: { rotulo: 'Frota', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'frota', ordem: 'frota' },

		combustivel: { rotulo: 'Combustível', grupo: 'Identificação', tipo: 'combustivel', dado: 'combustivel', ordem: false },
		// Cor do Delphi (TColor, número BGR): o front mostra a amostra
		cor: { rotulo: 'Cor', grupo: 'Identificação', tipo: 'cor', dado: 'cor', ordem: false },
		renavam: { rotulo: 'Renavam', grupo: 'Identificação', tipo: 'texto', sql: textoSql('cad_veic.RENAVAN') },
		tipo_veiculo: { rotulo: 'Tipo de veículo', grupo: 'Identificação', tipo: 'texto', sql: '(SELECT TRIM(t.DESCRICAO) FROM cad_tipoveiculo t WHERE t.ID = cad_veic.TIPO_VEICULO_ID AND cad_veic.TIPO_VEICULO_ID > 0)' },
		transportadora: { rotulo: 'Transportadora', grupo: 'Vínculos', tipo: 'texto', sql: nomeFornecedor('cad_veic.TRANSPORTADORA') },
		proprietario: { rotulo: 'Proprietário', grupo: 'Vínculos', tipo: 'texto', sql: nomeFornecedor('cad_veic.VEICULO_PROPRIETARIO_ID') },
		ult_atendimento: { rotulo: 'Último atendimento', grupo: 'Manutenção e uso', tipo: 'data', sql: dataSql('cad_veic.ULT_ATENDIMENTO') },
		ult_km: { rotulo: 'Último km', grupo: 'Manutenção e uso', tipo: 'numero', sql: 'NULLIF(cad_veic.ULT_KM, 0)' },
		ult_revisao: { rotulo: 'Última revisão', grupo: 'Manutenção e uso', tipo: 'data', sql: dataSql('cad_veic.ULT_REVISAO') },
		ult_horimetro: { rotulo: 'Último horímetro', grupo: 'Manutenção e uso', tipo: 'numero', sql: 'NULLIF(cad_veic.ULTIMO_HORIMETRO, 0)' },
		get pedidos() { return { rotulo: 'Orçamentos/pedidos', grupo: 'Manutenção e uso', tipo: 'quantidade', sql: PEDIDOS(filiais) }; },
		ordens_servico: { rotulo: 'Ordens de serviço', grupo: 'Manutenção e uso', tipo: 'quantidade', sql: ORDENS('') },
		peso: { rotulo: 'Capacidade (kg)', grupo: 'Transporte', tipo: 'numero', sql: 'NULLIF(cad_veic.PESO, 0)' },
		tara: { rotulo: 'Tara (kg)', grupo: 'Transporte', tipo: 'numero', sql: 'NULLIF(cad_veic.TARA, 0)' },
		reboque_placa: { rotulo: 'Placa do reboque', grupo: 'Transporte', tipo: 'texto', sql: textoSql('cad_veic.REBOQUE_PLACA') },
		tipo_rodado: { rotulo: 'Tipo de rodado', grupo: 'Transporte', tipo: 'texto', sql: casoSql('cad_veic.INFO_RODO_TIPO_RODADO', RODADOS) },
		tipo_carroceria: { rotulo: 'Tipo de carroceria', grupo: 'Transporte', tipo: 'texto', sql: `NULLIF(${casoSql('cad_veic.INFO_RODO_TIPO_CARROCERIA', CARROCERIAS)}, 'Não aplicável')` },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas e observações', tipo: 'data', sql: dataSql('cad_veic.DATA_CADASTRO') },
		observacoes: { rotulo: 'Observações', grupo: 'Datas e observações', tipo: 'texto', sql: "NULLIF(TRIM(CAST(LEFT(cad_veic.OBSERVACOES, 200) AS CHAR)), '')", ordem: false },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem cliente vinculado', definicao: { op: 'E', itens: [{ campo: 'cliente', operador: 'vazio' }] } },
	{ nome: 'Sem atendimento há mais de 1 ano', definicao: { op: 'E', itens: [{ campo: 'ult_atendimento', operador: 'mais_de_dias', valor: 365 }] } },
	{ nome: 'Revisão há mais de 180 dias', definicao: { op: 'E', itens: [{ campo: 'ult_revisao', operador: 'mais_de_dias', valor: 180 }] } },
	{ nome: 'Sem Renavam', definicao: { op: 'E', itens: [{ campo: 'renavam', operador: 'vazio' }] } },
	{ nome: 'Cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const legivel = (t) => String(t || '').charAt(0) + String(t || '').slice(1).toLowerCase();

/** GET /veiculos/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const pub = `${P()}_publico`;
		const [marcas, tipos, combustiveis] = await Promise.all([
			consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${pub}.cad_marc WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT ID valor, TRIM(DESCRICAO) texto FROM ${pub}.cad_tipoveiculo WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT DISTINCT TRIM(COMBUSTIVEL) valor FROM ${pub}.cad_veic WHERE TRIM(COMBUSTIVEL) <> '' ORDER BY 1`).catch(() => []),
		]);
		const opcoes = {
			uf_placa: UFS.map((uf) => ({ valor: uf, texto: uf })), marca: marcas, tipo_veiculo: tipos,
			combustivel: combustiveis.map((c) => ({ valor: c.valor, texto: legivel(c.valor) })), controle_revisao: doMapa(CONTROLES),
			tipo_rodado: doMapa(RODADOS), tipo_carroceria: doMapa(CARROCERIAS),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de veículos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
