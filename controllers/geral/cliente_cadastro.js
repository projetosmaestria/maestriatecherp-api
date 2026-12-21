const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const parametrosCliente = require('../../utils/parametros_cliente');
const auditoria = require('../../utils/auditoria');
const adicionais = require('./cliente_dados_adicionais');

/*
 * Cadastro completo do cliente (como o CADCLIENTES.pas do desktop): campos fiscais, endereços de entrega e
 * cobrança, crédito, transportadora, listas vinculadas (formas de pagamento, tipos de recebimento, tabelas de
 * preço e atividades/CNAE) e as regras dos parâmetros do sistema e da empresa (utils/parametros_cliente.js).
 * Usado por controllers/geral/cliente.js na leitura, na validação e na gravação.
 *
 *   GET /cliente/parametros         regras do cadastro e opções das listas (formulário do SAX Web)
 *   GET /cliente/endereco_repetido  clientes com o mesmo endereço (aviso antes de gravar, como o desktop)
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const executar = (sql, replacements) => publico.query(sql, { replacements });
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO', 'EX'];
const soDigitos = (v) => String(v || '').replace(/\D/g, '');

const ATIVIDADES = { D: 'Distribuidora', I: 'Indústria', O: 'O.N.G.', M: 'Órgão público municipal', E: 'Órgão público estadual', F: 'Órgão público federal', P: 'Prestadora de serviços', R: 'Revendedora', U: 'Outro' };
const REGIMES = { S: 'Simples Nacional', SE: 'Simples Nacional (excesso de sublimite)', N: 'Normal' };
// Modalidade do frete da NF-e (Funcoes.FreteToStrCliente do desktop); vazio = nenhum
const FRETES = { C: 'Por conta do emitente (CIF)', F: 'Por conta do destinatário (FOB)', T: 'Por conta de terceiros', R: 'Próprio remetente', D: 'Próprio destinatário', S: 'Sem frete' };
// Indicador de presença da NF-e: o desktop grava a posição da lista (6 = "9 - outros"); -1 usa o padrão da empresa
const PRESENCAS = { '-1': 'Padrão da empresa', 0: 'Não se aplica', 1: 'Operação presencial', 2: 'Não presencial, pela internet', 3: 'Não presencial, teleatendimento', 4: 'NFC-e com entrega a domicílio', 5: 'Presencial, fora do estabelecimento', 6: 'Não presencial, outros' };

// Campos simples novos: tipo, limite e rótulo (o mesmo da tela, usado no log e nas mensagens)
const CAMPOS = {
	consumidor_final: { tipo: 'sn', rotulo: 'Consumidor final' },
	contrib: { tipo: 'sn', rotulo: 'Contribuinte de ICMS' },
	ativ_empr: { tipo: 'lista', valores: ATIVIDADES, rotulo: 'Tipo de empresa' },
	atac_varejo: { tipo: 'lista', valores: { A: 'Atacado', V: 'Varejo' }, rotulo: 'Atacado/varejo' },
	regime_tribut: { tipo: 'lista', valores: REGIMES, rotulo: 'Regime tributário' },
	estrangeiro: { tipo: 'sn', rotulo: 'Estrangeiro' },
	data_nasc: { tipo: 'data', rotulo: 'Data de nascimento/fundação' },
	cmc: { tipo: 'texto', max: 15, rotulo: 'Inscrição municipal' },
	suframa: { tipo: 'texto', max: 9, rotulo: 'Inscrição SUFRAMA' },
	indicador_presenca: { tipo: 'lista', valores: PRESENCAS, numero: true, rotulo: 'Indicador de presença (NF-e)' },
	frete: { tipo: 'lista', valores: { '': 'Nenhum', ...FRETES }, rotulo: 'Modalidade do frete' },
	transportadora_id: { tipo: 'vinculo', rotulo: 'Transportadora' },
	dia_venc_padrao: { tipo: 'inteiro', min: 0, max: 31, rotulo: 'Dia de vencimento' },
	limite_credito: { tipo: 'moeda', min: 0, max: 99999999.99, rotulo: 'Limite de crédito' },
	dias_bloqueio: { tipo: 'inteiro', min: 0, max: 9999, rotulo: 'Dias para bloqueio financeiro' },
	bloqueado: { tipo: 'sn', rotulo: 'Bloqueado' },
	bloq_motivo: { tipo: 'texto', max: 5000, rotulo: 'Motivo do bloqueio' },
	janela_inicio: { tipo: 'hora', rotulo: 'Janela de entrega (início)' },
	janela_fim: { tipo: 'hora', rotulo: 'Janela de entrega (término)' },
};
// Endereços de entrega (_e) e cobrança (_c)
const ENDERECO = { endereco: 100, numero: 10, complemento: 255, bairro: 100, cidade: 50, estado: 2, pais: 4, cep: 9, email: 5000, codigo_ibge: 0 };
const NOMES_ENDERECO = { e: 'entrega', c: 'cobrança' };
Object.entries(NOMES_ENDERECO).forEach(([s, nome]) => {
	const rotulos = { endereco: 'Endereço', numero: 'Número', complemento: 'Complemento', bairro: 'Bairro', cidade: 'Cidade', estado: 'UF', pais: 'País', cep: 'CEP', email: 'E-mail', codigo_ibge: 'Código IBGE' };
	Object.entries(ENDERECO).forEach(([c, max]) => {
		CAMPOS[`${c}_${s}`] = c === 'codigo_ibge' ? { tipo: 'inteiro', min: 0, max: 9999999, rotulo: `${rotulos[c]} (${nome})` }
			: { tipo: c === 'estado' ? 'uf' : 'texto', max, rotulo: `${rotulos[c]} (${nome})` };
	});
});

// Dados adicionais (condições comerciais, padrões, CRM, dados pessoais, referências, Serasa...): fora do model,
// lidos e gravados por cliente_dados_adicionais.js
Object.assign(CAMPOS, adicionais.CAMPOS);

const LISTAS = {
	formas: { rotulo: 'Formas de pagamento' },
	tipos: { rotulo: 'Tipos de recebimento' },
	tabelas: { rotulo: 'Tabelas de preço' },
	atividades: { rotulo: 'Atividades/CNAE' },
};

/** Valida e normaliza os campos novos que vieram no corpo (os ausentes ficam como estão). */
async function validarCampos(body, dados, problemas) {
	for (const [campo, def] of Object.entries(CAMPOS)) {
		if (body[campo] === undefined) continue;
		let v = body[campo] === null ? '' : body[campo];
		const r = def.rotulo;
		switch (def.tipo) {
			case 'sn':
				if (!['S', 'N'].includes(String(v).toUpperCase())) { problemas.push(`${r}: use Sim ou Não`); continue; }
				v = String(v).toUpperCase();
				break;
			case 'lista':
				if (!Object.prototype.hasOwnProperty.call(def.valores, String(v))) { problemas.push(`${r} inválido`); continue; }
				v = def.numero ? Number(v) : String(v);
				if (def.nulo && v === '') v = null;
				break;
			case 'uf':
				v = String(v).trim().toUpperCase();
				if (v && !UFS.includes(v)) { problemas.push(`${r} inválida`); continue; }
				break;
			case 'texto':
			case 'blob':
				v = def.tipo === 'blob' ? String(v).replace(/\s+$/, '') : String(v).trim();
				if (v.length > def.max) { problemas.push(`${r} deve ter até ${def.max} caracteres`); continue; }
				if (def.email && v && !/^\S+@\S+\.\S+$/.test(v)) { problemas.push(`${r} inválido`); continue; }
				break;
			case 'inteiro':
			case 'moeda':
			case 'decimal':
				if (v === '') v = 0;
				v = Number(v);
				if (!Number.isFinite(v) || v < def.min || v > def.max || (def.tipo === 'inteiro' && !Number.isInteger(v))) { problemas.push(`${r} deve ficar entre ${def.min} e ${def.max}`); continue; }
				if (def.tipo !== 'inteiro') v = Math.round(v * 100) / 100;
				break;
			case 'data':
				v = String(v).trim().slice(0, 10);
				if (!v) v = '1899-12-30'; // data vazia, como o desktop grava
				else if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)) || (!def.futuro && v > new Date().toISOString().slice(0, 10))) { problemas.push(`${r} inválida`); continue; }
				break;
			case 'hora':
				v = String(v).trim();
				if (!v) v = null;
				else if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(v)) { problemas.push(`${r} inválida (use HH:MM)`); continue; }
				else v = v.length === 5 ? `${v}:00` : v;
				break;
			case 'vinculo':
				v = Number(helper.verificarDecodificarPk(v)) || 0;
				if (v && !(await consultar(def.existe ? def.existe() : 'SELECT 1 FROM cad_forn WHERE CODIGO = :v', { v })).length) { problemas.push(`${def.existe ? r : 'Transportadora'} não encontrado(a): ${v}`); continue; }
				if (!v && def.nulo) v = null;
				break;
			default:
		}
		dados[campo] = v;
	}
	// CEP sem preenchimento grava como o desktop; motivo do bloqueio só com o cliente bloqueado
	['cep_e', 'cep_c'].forEach((c) => { if (dados[c] !== undefined && !soDigitos(dados[c])) dados[c] = '00000-000'; });
	['pais_e', 'pais_c'].forEach((c) => { if (dados[c] !== undefined && !dados[c]) dados[c] = '1058'; });
	if (dados.bloqueado === 'N') dados.bloq_motivo = '';
	adicionais.ajustar(dados);
	if (dados.janela_inicio && dados.janela_fim && dados.janela_inicio > dados.janela_fim) problemas.push('Janela de entrega: o início é depois do término');
}

/** Listas vinculadas que vieram no corpo, já validadas: { formas, tipos, tabelas, atividades } (ausentes = não mexer). */
async function validarListas(body, dados, problemas) {
	const listas = {};
	const ids = (lista, chave) => [...new Set((Array.isArray(lista) ? lista : []).map((x) => Number(typeof x === 'object' && x ? x[chave] : x)).filter((n) => n > 0))];
	const existentes = async (sql, lista) => (lista.length ? (await consultar(sql, { ids: lista })).map((r) => Number(r.c)) : []);

	if (Array.isArray(body.formas_pagamento)) {
		const lista = ids(body.formas_pagamento, 'forma_pagamento_id');
		const ok = await existentes('SELECT CODIGO c FROM cad_fpgt WHERE CODIGO IN (:ids)', lista);
		lista.filter((i) => !ok.includes(i)).forEach((i) => problemas.push(`Forma de pagamento ${i} não encontrada`));
		listas.formas = lista;
	}
	if (Array.isArray(body.tipos_recebimento)) {
		const lista = ids(body.tipos_recebimento, 'tipo_recebimento_id');
		const ok = await existentes(`SELECT DISTINCT CODIGO c FROM ${P()}_financeiro.tip_rece WHERE CODIGO IN (:ids)`, lista);
		lista.filter((i) => !ok.includes(i)).forEach((i) => problemas.push(`Tipo de recebimento ${i} não encontrado`));
		listas.tipos = lista;
	}
	if (Array.isArray(body.tabelas_preco)) {
		const lista = ids(body.tabelas_preco, 'tabela');
		const ok = await existentes('SELECT CODIGO c FROM tab_precos WHERE CODIGO IN (:ids)', lista);
		lista.filter((i) => !ok.includes(i)).forEach((i) => problemas.push(`Tabela de preço ${i} não encontrada`));
		// Uma tabela padrão (a marcada ou, sem marcação, a primeira), como o desktop grava
		const marcada = body.tabelas_preco.find((t) => t && typeof t === 'object' && String(t.padrao).toUpperCase() === 'S');
		const padrao = marcada && lista.includes(Number(marcada.tabela)) ? Number(marcada.tabela) : lista[0];
		listas.tabelas = lista.map((tabela) => ({ tabela, padrao: tabela === padrao ? 'S' : 'N' }));
	}
	if (Array.isArray(body.atividades)) {
		const lista = ids(body.atividades, 'atividade');
		const ok = await existentes('SELECT CODIGO c FROM cad_ativ WHERE CODIGO IN (:ids)', lista);
		lista.filter((i) => !ok.includes(i)).forEach((i) => problemas.push(`Atividade ${i} não encontrada`));
		listas.atividades = lista;
	}
	// Forma e tipo padrão: o padrão escolhido entra na lista do cliente; sem padrão, fica a primeira da lista.
	// Sem nenhum, grava 0 como o desktop (as colunas não aceitam nulo: com null o cadastro respondia 500)
	for (const [lista, campo] of [['formas', 'forma_pagamento_id'], ['tipos', 'tipo_recebimento_id']]) {
		const padrao = body[campo] !== undefined ? Number(body[campo]) || 0 : undefined;
		if (!listas[lista]) {
			if (padrao !== undefined) dados[campo] = padrao;
			continue;
		}
		if (padrao && !listas[lista].includes(padrao)) listas[lista].unshift(padrao);
		dados[campo] = padrao || listas[lista][0] || 0;
	}
	return listas;
}

/**
 * Campos obrigatórios pelos parâmetros (mensagens do desktop). "final" é o cliente como ficará (gravado + corpo);
 * "listas" traz as listas finais (tabelas para "exigir tabela de preço").
 */
function conferirObrigatorios(regras, final, tabelas, problemas) {
	// Número vazio ou só zeros é inválido; "S/N" vale, como no desktop
	const vazio = (v) => { const t = String(v ?? '').trim(); return !t || /^0+$/.test(t); };
	if (regras.exigir_rg && !String(final.rg || '').trim()) problemas.push(final.tipo === 'F' ? 'Informe o RG (obrigatório pelos parâmetros da empresa)' : 'Informe a inscrição estadual ou "ISENTO" (obrigatória pelos parâmetros da empresa)');
	if (regras.exigir_endereco) {
		const faltam = [];
		if (soDigitos(final.cep).length !== 8 || /^0+$/.test(soDigitos(final.cep))) faltam.push('CEP');
		if (!String(final.endereco || '').trim()) faltam.push('endereço');
		if (vazio(final.numero)) faltam.push('número');
		if (!String(final.cidade || '').trim()) faltam.push('cidade');
		if (!String(final.estado || '').trim()) faltam.push('UF');
		if (!String(final.pais || '').trim()) faltam.push('país');
		if (!Number(final.codigo_ibge)) faltam.push('código IBGE');
		if (soDigitos(final.telefone).length < 10 || /^0+$/.test(soDigitos(final.telefone).slice(2))) faltam.push('telefone');
		if (faltam.length) problemas.push(`Endereço completo obrigatório pelos parâmetros da empresa: informe ${faltam.join(', ')}`);
		[['e', 'entrega'], ['c', 'cobrança']].forEach(([s, nome]) => {
			if (String(final[`endereco_${s}`] || '').trim() && vazio(final[`numero_${s}`])) problemas.push(`Informe o número do endereço de ${nome}`);
		});
	}
	if (regras.exigir_vendedor && !Number(helper.verificarDecodificarPk(final.vendedor_id))) problemas.push('Informe o vendedor (obrigatório pelos parâmetros do sistema)');
	if (regras.exigir_rede_grupo && !Number(final.rede_grupo_id)) problemas.push('Informe a rede/grupo (obrigatória pelos parâmetros do sistema)');
	if (regras.exigir_tabela_preco && !(tabelas || []).length) problemas.push('Vincule pelo menos uma tabela de preço (obrigatória pelos parâmetros do sistema)');
}

/** Grava as listas que vieram (apaga e regrava por cliente, como o desktop). */
async function gravarListas(codigo, listas) {
	const c = Number(codigo);
	if (listas.formas) {
		await executar('DELETE FROM cliente_formas_pagamento WHERE CLIENTE_ID = :c', { c });
		for (const [i, f] of listas.formas.entries()) await executar('INSERT INTO cliente_formas_pagamento (CLIENTE_ID, FORMA_PAGAMENTO_ID, SEQUENCIA) VALUES (:c, :f, :s)', { c, f, s: i + 1 });
	}
	if (listas.tipos) {
		await executar('DELETE FROM cliente_tipos_recebimento WHERE CLIENTE_ID = :c', { c });
		for (const [i, t] of listas.tipos.entries()) await executar('INSERT INTO cliente_tipos_recebimento (CLIENTE_ID, TIPO_RECEBIMENTO_ID, SEQUENCIA) VALUES (:c, :t, :s)', { c, t, s: i + 1 });
	}
	if (listas.tabelas) {
		await executar('DELETE FROM tabprecos_cliente WHERE CLIENTE = :c', { c });
		for (const t of listas.tabelas) await executar('INSERT INTO tabprecos_cliente (CLIENTE, COD_TABELA, PADRAO) VALUES (:c, :t, :p)', { c, t: t.tabela, p: t.padrao });
	}
	if (listas.atividades) {
		await executar('DELETE FROM cli_ativ WHERE CLIENTE = :c', { c });
		for (const [i, a] of listas.atividades.entries()) await executar('INSERT INTO cli_ativ (CLIENTE, ATIVIDADE, SEQUENCIA) VALUES (:c, :a, :s)', { c, a, s: i + 1 });
	}
}

/** Listas do cliente com os nomes, para o formulário e o log. */
async function listasDoCliente(codigo) {
	const c = Number(codigo);
	const [formas, tipos, tabelas, atividades] = await Promise.all([
		consultar(`SELECT f.FORMA_PAGAMENTO_ID codigo, TRIM(p.DESCRICAO) descricao FROM cliente_formas_pagamento f LEFT JOIN cad_fpgt p ON p.CODIGO = f.FORMA_PAGAMENTO_ID
			WHERE f.CLIENTE_ID = :c GROUP BY f.FORMA_PAGAMENTO_ID ORDER BY MIN(f.SEQUENCIA), MIN(f.Id)`, { c }),
		consultar(`SELECT t.TIPO_RECEBIMENTO_ID codigo, (SELECT TRIM(r.NOME) FROM ${P()}_financeiro.tip_rece r WHERE r.CODIGO = t.TIPO_RECEBIMENTO_ID LIMIT 1) descricao
			FROM cliente_tipos_recebimento t WHERE t.CLIENTE_ID = :c GROUP BY t.TIPO_RECEBIMENTO_ID ORDER BY MIN(t.SEQUENCIA), MIN(t.Id)`, { c }),
		consultar(`SELECT tc.COD_TABELA codigo, TRIM(t.DESCRICAO) descricao, tc.PADRAO padrao, t.ATIVO ativo FROM tabprecos_cliente tc LEFT JOIN tab_precos t ON t.CODIGO = tc.COD_TABELA
			WHERE tc.CLIENTE = :c ORDER BY tc.PADRAO = 'S' DESC, tc.CODIGO`, { c }),
		consultar(`SELECT ca.ATIVIDADE codigo, TRIM(a.NOME) descricao, a.CNAE cnae FROM cli_ativ ca LEFT JOIN cad_ativ a ON a.CODIGO = ca.ATIVIDADE
			WHERE ca.CLIENTE = :c ORDER BY ca.SEQUENCIA, ca.CODIGO`, { c }),
	]);
	return { formas, tipos, tabelas, atividades };
}

/** Texto das listas e dos campos novos no formato do log (rótulos da tela, valores legíveis). */
function paraLog(c, listas) {
	const dados = {};
	for (const [campo, def] of Object.entries(CAMPOS)) {
		let v = c[campo];
		if (def.tipo === 'sn') v = { S: 'Sim', N: 'Não' }[v] ?? v;
		else if (def.tipo === 'lista') v = def.valores[String(v ?? '')] ?? v;
		else if (def.tipo === 'data') v = v && String(v).slice(0, 10) > '1900-01-01' ? String(v).slice(0, 10).split('-').reverse().join('/') : '';
		else if (def.tipo === 'moeda' || def.tipo === 'decimal') v = Number(v) ? Number(v).toFixed(2).replace('.', ',') : '';
		else if (def.tipo === 'inteiro' || def.tipo === 'vinculo') v = Number(v) ? String(Number(v)) : '';
		else if (def.tipo === 'blob') v = adicionais.deBlob(v);
		else if (campo.startsWith('cep_') && !/[1-9]/.test(String(v || ''))) v = '';
		dados[campo] = v ?? '';
	}
	if (listas) {
		const padraoForma = Number(c.forma_pagamento_id) || 0;
		const padraoTipo = Number(c.tipo_recebimento_id) || 0;
		dados.formas = listas.formas.map((f) => `${f.descricao || f.codigo}${Number(f.codigo) === padraoForma ? ' (padrão)' : ''}`).join(', ');
		dados.tipos = listas.tipos.map((t) => `${t.descricao || t.codigo}${Number(t.codigo) === padraoTipo ? ' (padrão)' : ''}`).join(', ');
		dados.tabelas = listas.tabelas.map((t) => `${t.descricao || t.codigo}${t.padrao === 'S' ? ' (padrão)' : ''}`).join(', ');
		dados.atividades = listas.atividades.map((a) => a.descricao || a.codigo).join(', ');
	}
	return dados;
}

const ROTULOS = Object.fromEntries([...Object.entries(CAMPOS).map(([k, d]) => [k, d.rotulo]), ...Object.entries(LISTAS).map(([k, d]) => [k, d.rotulo])]);

/**
 * Troca o vendedor dos outros clientes da mesma rede/grupo (parâmetro "alteração dinâmica de vendedor"), numa
 * transação (todos ou nenhum), com DATA_RECAD, o histórico de vendedor e a auditoria de cada cliente.
 */
async function trocarVendedorDaRede(req, codigo, rede, vendedor) {
	if (!Number(rede)) return 0;
	const vendedorLog = async (cod) => {
		if (!Number(cod)) return '';
		const [v] = await consultar("SELECT COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) nome FROM cad_vend WHERE CODIGO = :c", { c: cod });
		return `${v ? v.nome : ''} (${cod})`;
	};
	const registrar = require('./cliente_acoes').registrarTrocaVendedor;
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	const hoje = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
	const outros = await publico.transaction(async (transaction) => {
		const lista = await publico.query("SELECT CODIGO codigo, VENDEDOR vendedor, TRIM(NOME) nome, TRIM(APELIDO) apelido FROM cad_clie WHERE REDE_GRUPO = :rede AND CODIGO <> :codigo AND VENDEDOR <> :vendedor FOR UPDATE",
			{ replacements: { rede, codigo, vendedor }, type: QueryTypes.SELECT, transaction });
		for (const o of lista) {
			await publico.query('UPDATE cad_clie SET VENDEDOR = :vendedor, DATA_RECAD = :hoje WHERE CODIGO = :c', { replacements: { vendedor, hoje, c: o.codigo }, transaction });
			await registrar(req, o.codigo, o.vendedor, vendedor, { transaction,
				observacao: `VENDEDOR ${Number(o.vendedor) || 0} ALTERADO PARA O VENDEDOR ${Number(vendedor) || 0} JUNTO COM O CLIENTE ${codigo} DA MESMA REDE/GRUPO (MaestriaTech)` });
		}
		return lista;
	});
	// Auditoria depois do commit, com o rótulo do cadastro de clientes
	const novo = await vendedorLog(vendedor);
	for (const o of outros) {
		await auditoria.registrar(req, {
			tabela: 'cad_clie', entidade: 'Cliente', registroId: o.codigo, acao: 'A', descricao: /[\p{L}\p{N}]/u.test(o.apelido || '') ? o.apelido : o.nome,
			rotulos: { vendedor_id: 'Vendedor' }, antes: { vendedor_id: await vendedorLog(o.vendedor) }, depois: { vendedor_id: novo },
		});
		// Mercos: vínculo do vendedor do cliente (com o código do vendedor anterior), como o desktop
		await require('../../services/integracao/mercos/enfileirar').aoGravarCliente(o.codigo, { vendedorAnterior: Number(o.vendedor) || 0, vendedorNovo: Number(vendedor) || 0 });
	}
	return outros.length;
}

/** GET /cliente/parametros — regras do cadastro e opções das listas para o formulário. */
async function parametros(req, res) {
	try {
		const [regras, formas, tipos, tabelas] = await Promise.all([
			parametrosCliente.regras(),
			consultar("SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, ATIVO ativo FROM cad_fpgt WHERE TRIM(DESCRICAO) <> '' ORDER BY ATIVO = 'N', DESCRICAO"),
			consultar(`SELECT CODIGO codigo, MAX(TRIM(NOME)) descricao, MAX(ATIVO) ativo FROM ${P()}_financeiro.tip_rece WHERE TRIM(NOME) <> '' GROUP BY CODIGO ORDER BY MAX(ATIVO) = 'N', descricao`),
			consultar("SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, ATIVO ativo FROM tab_precos WHERE TRIM(DESCRICAO) <> '' ORDER BY ATIVO = 'N', DESCRICAO"),
		]);
		res.json({ regras, opcoes: { formas, tipos, tabelas, atividades_empresa: ATIVIDADES, regimes: REGIMES, fretes: FRETES, presencas: PRESENCAS, adicionais: await adicionais.opcoes(req) } });
	} catch (erro) {
		console.error('Parâmetros do cadastro de clientes:', erro);
		res.status(500).json({ message: 'Não foi possível carregar os parâmetros do cadastro de clientes.' });
	}
}

/** GET /cliente/endereco_repetido?endereco=&numero=&complemento=&cep=&cidade=&estado=&codigo= — mesmo critério do desktop. */
async function enderecoRepetido(req, res) {
	try {
		const q = req.query;
		const endereco = String(q.endereco || '').trim();
		if (!endereco || !soDigitos(q.cep)) return res.json({ data: [] });
		const codigo = Number(helper.verificarDecodificarPk(q.codigo)) || 0;
		const lista = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(APELIDO) apelido FROM cad_clie
			WHERE TRIM(ENDERECO) = :endereco AND TRIM(NUMERO) = :numero AND TRIM(COMPLEMENTO) = :complemento AND CEP = :cep
			  AND TRIM(CIDADE) = :cidade AND ESTADO = :estado AND CODIGO <> :codigo LIMIT 5`, {
			endereco, numero: String(q.numero || '').trim(), complemento: String(q.complemento || '').trim(), cep: String(q.cep || '').trim(),
			cidade: String(q.cidade || '').trim(), estado: String(q.estado || '').trim().toUpperCase(), codigo,
		});
		res.json({ data: lista.map((c) => ({ ...c, codigo: helper.verificarCodificarPk(c.codigo) })) });
	} catch (erro) {
		console.error('Endereço repetido:', erro);
		res.json({ data: [] });
	}
}

module.exports = {
	CAMPOS, LISTAS, ROTULOS, validarCampos, validarListas, conferirObrigatorios, gravarListas, listasDoCliente, paraLog,
	trocarVendedorDaRede, parametros, enderecoRepetido,
};
