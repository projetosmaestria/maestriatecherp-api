const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const { TIPOS: TIPOS_PRODUTO } = require('../../utils/produto_tipos');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtro avançado e colunas da grid de Montagem > Necessidades de montagem (controllers/compra/necessidade_montagem.js).
 *
 * A listagem é calculada na API, então o filtro avançado é aplicado em memória (utils/filtro_avancado_memoria.js) sobre a
 * linha já calculada: só esconde linhas, sem mudar a conta — o pedido escondido continua consumindo o estoque. O `sql`
 * dos campos é só um rótulo (compilar() exige a chave): nada do que vem da tela vira SQL. Mantenha CAMPOS e COLUNAS
 * alinhados com as linhas montadas por calcularTudo() no controller.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

const calc = (chave) => ({ sql: `calc.${chave}`, valor: (r) => r[chave] });

// Por texto, como na coluna Situação (AI e AP são "Em aberto")
const SITUACOES = { 'Em aberto': 'Em aberto', 'Faturado parcial': 'Faturado parcial', Orçamento: 'Orçamento' };

/** Campos do filtro avançado (pedido, cliente, produto e números da conta). */
function campos() {
	return {
		// Pedido
		pedido: { rotulo: 'Número do pedido', grupo: 'Pedido', tipo: 'numero', ...calc('pedido') },
		id_interna: { rotulo: 'ID interna', grupo: 'Pedido', tipo: 'texto', ...calc('id_interna') },
		situacao: { rotulo: 'Situação do pedido', grupo: 'Pedido', tipo: 'lista', valorTexto: true, ...calc('situacao_texto') },
		destacar: { rotulo: 'Pedido destacado', grupo: 'Pedido', tipo: 'sn', ...calc('destacar') },
		pronta_entrega: { rotulo: 'Pronta entrega', grupo: 'Pedido', tipo: 'sn', ...calc('pronta_entrega') },
		data_pedido: { rotulo: 'Data do pedido', grupo: 'Pedido', tipo: 'data', ...calc('data_pedido') },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Pedido', tipo: 'data', ...calc('data_cadastro') },
		previsao: { rotulo: 'Previsão de entrega', grupo: 'Pedido', tipo: 'data', ...calc('previsao') },
		sem_previsao: { rotulo: 'Sem previsão de entrega', grupo: 'Pedido', tipo: 'sn', sql: 'calc.previsao', valor: (r) => (r.previsao ? 'N' : 'S') },
		previsao_vencida: { rotulo: 'Previsão de entrega vencida', grupo: 'Pedido', tipo: 'sn', ...calc('previsao_vencida') },
		empresa: { rotulo: 'Empresa', grupo: 'Pedido', tipo: 'lista', ...calc('filial') },
		setor: { rotulo: 'Setor de origem', grupo: 'Pedido', tipo: 'lista', ...calc('setor') },
		vendedor: { rotulo: 'Vendedor', grupo: 'Pedido', tipo: 'lista', ...calc('vendedor'), busca: { endpoint: '/colaborador/', titulo: 'Selecionar vendedor' } },
		transportadora: { rotulo: 'Transportadora', grupo: 'Pedido', tipo: 'lista', ...calc('transportadora'), busca: { endpoint: '/fornecedor/', titulo: 'Selecionar transportadora' } },

		// Cliente
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'lista', ...calc('cliente'), busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' } },
		cliente_nome: { rotulo: 'Nome ou razão social', grupo: 'Cliente', tipo: 'texto', sql: 'calc.cliente_nome', valor: (r) => [...new Set([r.cliente_nome, r.cliente_razao])].join(' ') },
		cidade: { rotulo: 'Cidade do cliente', grupo: 'Cliente', tipo: 'texto', ...calc('cidade') },
		uf: { rotulo: 'UF do cliente', grupo: 'Cliente', tipo: 'texto', ...calc('uf') },

		// Produto
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'lista', ...calc('produto'), busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' } },
		descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', ...calc('descricao') },
		descr_reduz: { rotulo: 'Descrição reduzida', grupo: 'Produto', tipo: 'texto', ...calc('descr_reduz') },
		referencia: { rotulo: 'Referência (nº original)', grupo: 'Produto', tipo: 'texto', ...calc('referencia') },
		complemento: { rotulo: 'Complemento do item', grupo: 'Produto', tipo: 'texto', ...calc('complemento') },
		grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'lista', ...calc('grupo'), semValor: 'grupo = 0' },
		// O código do subgrupo só vale dentro do grupo: o valor é "grupo:subgrupo" (como em Produtos)
		subgrupo: { rotulo: 'Subgrupo', grupo: 'Produto', tipo: 'lista', valorTexto: true, sql: 'calc.subgrupo', valor: (r) => (r.subgrupo ? `${r.grupo}:${r.subgrupo}` : '') },
		marca: { rotulo: 'Marca', grupo: 'Produto', tipo: 'lista', ...calc('marca'), semValor: 'marca = 0' },
		tipo: { rotulo: 'Tipo do produto', grupo: 'Produto', tipo: 'lista', ...calc('tipo_produto') },
		controla_lote: { rotulo: 'Controla lote/série', grupo: 'Produto', tipo: 'sn', ...calc('controla_lote') },
		tem_composicao: { rotulo: 'Com composição', grupo: 'Produto', tipo: 'sn', ...calc('tem_composicao'), ajuda: 'Da engenharia do produto ou personalizada no item do pedido.' },
		composicao_personalizada: { rotulo: 'Composição personalizada no pedido', grupo: 'Produto', tipo: 'sn', ...calc('composicao_personalizada') },

		// Números da conta (na unidade base do produto)
		nao_faturado: { rotulo: 'Não faturado', grupo: 'Conta', tipo: 'numero', ...calc('nao_faturado') },
		em_lote: { rotulo: 'Já em lote', grupo: 'Conta', tipo: 'numero', ...calc('em_lote') },
		falta: { rotulo: 'Falta do item', grupo: 'Conta', tipo: 'numero', ...calc('falta') },
		estoque_real: { rotulo: 'Estoque real no setor', grupo: 'Conta', tipo: 'numero', ...calc('estoque_real') },
		montando: { rotulo: 'Montando', grupo: 'Conta', tipo: 'numero', ...calc('montando') },
		minimo: { rotulo: 'Estoque mínimo', grupo: 'Conta', tipo: 'numero', ...calc('minimo') },
		disponivel: { rotulo: 'Disponível para o item', grupo: 'Conta', tipo: 'numero', ...calc('disponivel') },
		necessidade: { rotulo: 'Necessidade', grupo: 'Conta', tipo: 'numero', ...calc('necessidade') },
		montar: { rotulo: 'Montar (sugerido)', grupo: 'Conta', tipo: 'numero', ...calc('montar') },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): pedido_montagem, previsao_montagem, produto_montagem,
 * necessidade_montagem e montar_editavel. Todas com `dado`: a listagem devolve tudo.
 */
function colunas() {
	return {
		pedido: { rotulo: 'Pedido', grupo: 'Pedido', tipo: 'pedido_montagem', padrao: true, fixa: true, dado: 'pedido', ordem: 'pedido' },
		previsao: { rotulo: 'Previsão', grupo: 'Pedido', tipo: 'previsao_montagem', padrao: true, dado: 'previsao', ordem: 'previsao' },
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'produto_montagem', padrao: true, fixa: true, dado: 'descricao', ordem: 'produto' },
		unidade: { rotulo: 'Un.', grupo: 'Produto', tipo: 'texto', padrao: true, dado: 'unidade', ordem: false },
		nao_faturado: { rotulo: 'Não faturado', grupo: 'Conta', tipo: 'quantidade', padrao: true, dado: 'nao_faturado', ordem: 'nao_faturado' },
		estoque_real: { rotulo: 'Estoque real', grupo: 'Conta', tipo: 'quantidade', padrao: true, dado: 'estoque_real', ordem: 'estoque_real' },
		montando: { rotulo: 'Montando', grupo: 'Conta', tipo: 'quantidade', padrao: true, dado: 'montando', ordem: 'montando' },
		minimo: { rotulo: 'Mínimo', grupo: 'Conta', tipo: 'quantidade', padrao: true, dado: 'minimo', ordem: 'minimo' },
		em_lote: { rotulo: 'Já em lote', grupo: 'Conta', tipo: 'quantidade', padrao: true, dado: 'em_lote', ordem: 'em_lote' },
		necessidade: { rotulo: 'Necessidade', grupo: 'Conta', tipo: 'necessidade_montagem', padrao: true, dado: 'necessidade', ordem: 'necessidade' },
		montar: { rotulo: 'Montar', grupo: 'Conta', tipo: 'montar_editavel', padrao: true, fixa: true, dado: 'montar', ordem: 'montar' },

		falta: { rotulo: 'Falta do item', grupo: 'Conta', tipo: 'quantidade', dado: 'falta', ordem: 'falta' },
		disponivel: { rotulo: 'Disponível', grupo: 'Conta', tipo: 'quantidade', dado: 'disponivel', ordem: 'disponivel' },
		id_interna: { rotulo: 'ID interna', grupo: 'Pedido', tipo: 'texto', dado: 'id_interna', ordem: 'id_interna' },
		data_pedido: { rotulo: 'Data do pedido', grupo: 'Pedido', tipo: 'data', dado: 'data_pedido', ordem: 'data_pedido' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Pedido', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		empresa: { rotulo: 'Empresa', grupo: 'Pedido', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa' },
		setor: { rotulo: 'Setor', grupo: 'Pedido', tipo: 'texto', dado: 'setor_nome', ordem: 'setor' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Pedido', tipo: 'texto', dado: 'vendedor_nome', ordem: 'vendedor' },
		transportadora: { rotulo: 'Transportadora', grupo: 'Pedido', tipo: 'texto', dado: 'transportadora_nome', ordem: 'transportadora' },
		pronta_entrega: { rotulo: 'Pronta entrega', grupo: 'Pedido', tipo: 'sn', dado: 'pronta_entrega', ordem: 'pronta_entrega' },
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_nome', ordem: 'cliente' },
		cidade_uf: { rotulo: 'Cidade/UF', grupo: 'Cliente', tipo: 'texto', dado: 'cidade_uf', ordem: 'cidade_uf' },
		codigo: { rotulo: 'Código do produto', grupo: 'Produto', tipo: 'texto', dado: 'produto', ordem: 'codigo' },
		referencia: { rotulo: 'Referência', grupo: 'Produto', tipo: 'texto', dado: 'referencia', ordem: 'referencia' },
		descr_reduz: { rotulo: 'Descrição reduzida', grupo: 'Produto', tipo: 'texto', dado: 'descr_reduz', ordem: 'descr_reduz' },
		complemento: { rotulo: 'Complemento', grupo: 'Produto', tipo: 'texto', dado: 'complemento', ordem: 'complemento' },
		grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'texto', dado: 'grupo_nome', ordem: 'grupo' },
		subgrupo: { rotulo: 'Subgrupo', grupo: 'Produto', tipo: 'texto', dado: 'subgrupo_nome', ordem: 'subgrupo' },
		marca: { rotulo: 'Marca', grupo: 'Produto', tipo: 'texto', dado: 'marca_nome', ordem: 'marca' },
		tipo: { rotulo: 'Tipo do produto', grupo: 'Produto', tipo: 'texto', dado: 'tipo_nome', ordem: 'tipo' },
	};
}

const texto = (chave) => (l) => (l[chave] || '').toLocaleLowerCase('pt-BR');
const semEstoque = (chave) => (l) => (l[chave] ?? -Infinity); // pedido sem setor: o estoque não entra

/** Ordenações da listagem: campo => valor da linha. Sem previsão vem por último (a ordem em que o estoque é consumido). */
const ORDENS = {
	previsao: (l) => l.previsao || '9999-12-31', pedido: (l) => l.pedido, data_pedido: (l) => l.data_pedido || '', data_cadastro: (l) => l.data_cadastro || '',
	id_interna: texto('id_interna'), empresa: (l) => l.filial, setor: texto('setor_nome'), vendedor: texto('vendedor_nome'), transportadora: texto('transportadora_nome'),
	pronta_entrega: (l) => l.pronta_entrega, cliente: texto('cliente_nome'), cidade_uf: texto('cidade_uf'),
	produto: texto('descricao'), codigo: (l) => l.produto, referencia: texto('referencia'), descr_reduz: texto('descr_reduz'), complemento: texto('complemento'),
	grupo: texto('grupo_nome'), subgrupo: texto('subgrupo_nome'), marca: texto('marca_nome'), tipo: texto('tipo_nome'),
	nao_faturado: (l) => l.nao_faturado, em_lote: (l) => l.em_lote, falta: (l) => l.falta, necessidade: (l) => l.necessidade, montar: (l) => l.montar,
	estoque_real: semEstoque('estoque_real'), montando: semEstoque('montando'), minimo: semEstoque('minimo'), disponivel: semEstoque('disponivel'),
};

// Filtros prontos
const ATALHOS = [
	{ nome: 'Com necessidade', definicao: { op: 'E', itens: [{ campo: 'necessidade', operador: 'maior', valor: 0 }] } },
	{ nome: 'Previsão de entrega vencida', definicao: { op: 'E', itens: [{ campo: 'previsao_vencida', operador: 'sim' }] } },
	{ nome: 'Sem previsão de entrega', definicao: { op: 'E', itens: [{ campo: 'sem_previsao', operador: 'sim' }] } },
	{ nome: 'Pronta entrega', definicao: { op: 'E', itens: [{ campo: 'pronta_entrega', operador: 'sim' }] } },
	{ nome: 'Produtos sem composição', definicao: { op: 'E', itens: [{ campo: 'tem_composicao', operador: 'nao' }] } },
	{ nome: 'Composição personalizada no pedido', definicao: { op: 'E', itens: [{ campo: 'composicao_personalizada', operador: 'sim' }] } },
];

/** Nenhum campo ou coluna da tela tem permissão própria (não há custo nem preço). */
const permitido = async () => () => true;

const doMapa = (mapa) => Object.entries(mapa).map(([valor, t]) => ({ valor, texto: t }));

/** GET /necessidade_montagem/filtros — campos, operadores, opções das listas e filtros prontos (335.01). */
async function catalogo(req, res) {
	try {
		if (!(await helper.verificarPermissao('335.01', req.userId))) return res.status(403).json({ message: 'Sem permissão para consultar as necessidades de montagem (335.01).' });
		const [condEmpresa, condSetor] = await Promise.all([filiais.condicao(req, 'e.FILIAL'), filiais.condicao(req, 's.FILIAL')]);
		const [grupos, subgrupos, marcas, empresas, setores] = await Promise.all([
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PUB()}.cad_pgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CONCAT(s.COD_GRUPO, ':', s.CODIGO) valor, CONCAT(TRIM(g.NOME), ' › ', TRIM(s.DESCRICAO)) texto
				FROM ${PUB()}.subgrupos s JOIN ${PUB()}.cad_pgru g ON g.CODIGO = s.COD_GRUPO ORDER BY g.NOME, s.DESCRICAO`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${PUB()}.cad_pmar ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT e.FILIAL valor, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) texto FROM ${PRI()}.empresas e WHERE 1 = 1${condEmpresa} ORDER BY e.FILIAL`).catch(() => []),
			consultar(`SELECT s.CODIGO valor, TRIM(s.NOME) texto FROM ${PRI()}.setores s WHERE 1 = 1${condSetor} ORDER BY s.NOME`).catch(() => []),
		]);
		const opcoes = { grupo: grupos, subgrupo: subgrupos, marca: marcas, empresa: empresas, setor: setores, tipo: doMapa(TIPOS_PRODUTO), situacao: doMapa(SITUACOES) };
		const lista = catalogoPublico(campos(), () => true)
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das necessidades de montagem:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ORDENS, ATALHOS };
