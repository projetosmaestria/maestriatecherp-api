const { QueryTypes } = require('sequelize');
const principal = require('../databases/sq_principal');
const bancoEmpresa = require('./banco_empresa');

/*
 * Parâmetros que o SAX desktop usa no cadastro e na consulta de clientes (CADCLIENTES.pas e
 * u_consultaClientes.pas), lidos para aplicar as mesmas regras no SAX Web:
 *
 *   Parâmetros do sistema (principal.parametros, uma linha) — Parâmetros do sistema > Geral > Clientes
 *   Parâmetros da empresa (principal.empresas, uma linha por empresa/filial) — Empresa > Parâmetros
 *
 * No desktop vale a empresa escolhida no login; no SAX Web, a empresa com o CNPJ usado no login e,
 * sem ela (ou com banco único), a primeira empresa ativa.
 *
 * Os textos de SISTEMA e EMPRESA (rótulo e explicação) são os mesmos da tela Parâmetros > Parâmetros do sistema.
 */

const SN = { tipo: 'sn' };
const SISTEMA = {
	TIPO_PESSOA_NOVO_CADASTRO: { tipo: 'lista', opcoes: { J: 'Jurídica', F: 'Física' }, rotulo: 'Tipo de pessoa do cliente novo', ajuda: 'Tipo de pessoa que já vem marcado no cadastro de um cliente novo. Se a atividade da empresa for distribuidora ou indústria, o cliente novo começa sempre como pessoa jurídica.' },
	EXIGIR_VEND: { ...SN, rotulo: 'Exigir vendedor no cadastro', ajuda: 'O cliente só é gravado com um vendedor informado.' },
	OBRIGAR_REDE_GRUPO: { ...SN, rotulo: 'Exigir rede/grupo no cadastro', ajuda: 'O cliente só é gravado com uma rede/grupo informada.' },
	OBRIGAR_TABELA_PRECO: { ...SN, rotulo: 'Exigir tabela de preço no cadastro', ajuda: 'O cliente só é gravado com pelo menos uma tabela de preço vinculada (as tabelas que ele pode usar nas vendas).' },
	CAD_CLIENTE_CONSUMIDOR_FINAL: { ...SN, rotulo: 'Cliente novo já vem como consumidor final', ajuda: 'No cadastro de um cliente novo, o campo "Consumidor final" já vem marcado como Sim. Ajuda empresas que vendem principalmente para pessoas físicas.' },
	VINCULA_VENDEDOR_CLIENTE: { ...SN, rotulo: 'Vendedor que cadastra fica como vendedor do cliente', ajuda: 'Quando um vendedor cadastra um cliente novo, ele já vem preenchido como o vendedor do cliente.' },
	ALTERACAO_DINAMICA_VENDEDOR: { ...SN, rotulo: 'Trocar o vendedor de toda a rede/grupo', ajuda: 'Ao trocar o vendedor de um cliente que pertence a uma rede/grupo, o sistema pergunta se deve trocar também o vendedor dos outros clientes da mesma rede/grupo.' },
	PRAZO_DIAS_COMPRA_CLIENTE_ATIVO: { tipo: 'numero', min: 0, max: 9999, rotulo: 'Prazo (dias) para considerar o cliente ativo', ajuda: 'Na listagem de clientes do desktop, destaca como ativos os clientes que compraram, foram cadastrados ou recadastrados dentro deste número de dias. Zero desliga o destaque.' },
	DESTACAR_CLIENTES: { tipo: 'lista', opcoes: { COLUNA: 'Em uma coluna', LINHA: 'Na linha inteira' }, rotulo: 'Forma de destacar os clientes na listagem', ajuda: 'Como a listagem de clientes do desktop mostra o destaque dos clientes ativos: só em uma coluna colorida ou colorindo a linha inteira.' },
	NUMERO_CLIENTES_LISTADOS: { tipo: 'numero', min: 0, max: 100000, rotulo: 'Número de clientes listados na consulta', ajuda: 'Quantos clientes a consulta de clientes do desktop carrega por vez. O SAX Web pagina a listagem e não usa este número.' },
	BUSCAR_CLIENTES_MESMA_REDEGRUPO: { ...SN, rotulo: 'Mostrar clientes da mesma rede/grupo na pesquisa', ajuda: 'Na pesquisa de clientes das vendas do desktop, mostra também os outros clientes da mesma rede/grupo do cliente encontrado.' },
	ATUALIZA_DATA_COMPRA_REDE_GRUPO: { ...SN, rotulo: 'Atualizar a última compra de toda a rede/grupo', ajuda: 'Quando um cliente de uma rede/grupo compra, a data da última compra é atualizada em todos os clientes da mesma rede/grupo.' },
	PRAZO_DIAS_ULTIMO_CONTATO: { tipo: 'numero', min: 0, max: 999, rotulo: 'Prazo (dias) para o último contato', ajuda: 'Gestão de vendas do desktop: clientes sem contato registrado há mais que este número de dias aparecem para novo contato. Zero desliga.' },
	MESES_CLIENTE_COMPRARAM_PRODUTO: { tipo: 'numero', min: 0, max: 120, rotulo: 'Meses na consulta "clientes que compraram o produto"', ajuda: 'Quantos meses para trás a consulta de clientes que compraram um produto considera.' },
};
const EMPRESA = {
	RG_CLIENTE_OBRIGATORIO: { ...SN, rotulo: 'RG / inscrição estadual obrigatório', ajuda: 'O cliente só é gravado com o RG (pessoa física) ou a inscrição estadual (pessoa jurídica; "ISENTO" vale) preenchido.' },
	ENDERECO_CLIENTE_OBRIGATORIO: { ...SN, rotulo: 'Endereço completo obrigatório', ajuda: 'O cliente só é gravado com CEP, número, cidade, UF, país, código IBGE da cidade e telefone preenchidos. Os números dos endereços de cobrança e entrega, quando informados, também são conferidos. Necessário para emitir NF-e.' },
	CPF_REPETIDO: { ...SN, rotulo: 'Permitir CPF/CNPJ repetido', ajuda: 'Permite cadastrar mais de um cliente com o mesmo CPF/CNPJ (por exemplo, filiais com inscrições estaduais diferentes). Com "Não", o cadastro é recusado e mostra o cliente que já tem o documento.' },
	LIMITE_CREDITO: { tipo: 'moeda', min: 0, max: 99999999.99, rotulo: 'Limite de crédito padrão do cliente novo', ajuda: 'Valor que já vem preenchido no limite de crédito de um cliente novo. Zero deixa o cliente sem limite definido.' },
};

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const soDigitos = (v) => String(v || '').replace(/\D/g, '');

async function sistema() {
	const [linha] = await consultar(`SELECT ${Object.keys(SISTEMA).join(', ')} FROM parametros LIMIT 1`);
	return linha || {};
}

/** Empresa (filial) cujos parâmetros valem para o usuário: a do CNPJ do login ou a primeira ativa. */
async function empresaDoLogin() {
	let cnpj = '';
	try { cnpj = soDigitos(bancoEmpresa.atual().cnpj); } catch (e) { cnpj = ''; }
	const empresas = await consultar(`SELECT FILIAL filial, CNPJ cnpj, NOME_FANTASIA nome_fantasia, RAZAO_SOCIAL razao_social, CIDADE cidade, ESTADO estado, ATIV_EMPR ativ_empr,
		${Object.keys(EMPRESA).join(', ')} FROM empresas WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY FILIAL`);
	return (cnpj && empresas.find((e) => soDigitos(e.cnpj) === cnpj)) || empresas[0] || null;
}

/** Regras do cadastro de clientes já interpretadas (S/N viram booleanos). */
async function regras() {
	const [s, e] = await Promise.all([sistema(), empresaDoLogin()]);
	const sim = (v) => String(v || '').toUpperCase() === 'S';
	return {
		exigir_vendedor: sim(s.EXIGIR_VEND),
		exigir_rede_grupo: sim(s.OBRIGAR_REDE_GRUPO),
		exigir_tabela_preco: sim(s.OBRIGAR_TABELA_PRECO),
		consumidor_final_padrao: sim(s.CAD_CLIENTE_CONSUMIDOR_FINAL),
		vincular_vendedor: sim(s.VINCULA_VENDEDOR_CLIENTE),
		alteracao_dinamica_vendedor: sim(s.ALTERACAO_DINAMICA_VENDEDOR),
		exigir_rg: e ? sim(e.RG_CLIENTE_OBRIGATORIO) : false,
		exigir_endereco: e ? sim(e.ENDERECO_CLIENTE_OBRIGATORIO) : false,
		permitir_doc_repetido: e ? sim(e.CPF_REPETIDO) : false,
		limite_credito_padrao: e ? Number(e.LIMITE_CREDITO) || 0 : 0,
		// Cliente novo: cidade e UF da empresa; distribuidora/indústria cadastra pessoa jurídica
		cidade_padrao: e ? String(e.cidade || '').trim() : '',
		estado_padrao: e ? String(e.estado || '').trim() : '',
		pessoa_padrao: e && ['D', 'I'].includes(String(e.ativ_empr || '').trim().charAt(0)) ? 'J' : (s.TIPO_PESSOA_NOVO_CADASTRO === 'F' ? 'F' : 'J'),
		empresa: e ? { filial: e.filial, nome: String(e.nome_fantasia || '').trim() || String(e.razao_social || '').trim() } : null,
	};
}

module.exports = { SISTEMA, EMPRESA, sistema, empresaDoLogin, regras };
