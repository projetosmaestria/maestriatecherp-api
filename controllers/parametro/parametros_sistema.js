const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const parametrosCliente = require('../../utils/parametros_cliente');
const assistente = require('../../mcp/enderecos');
const { ASSUNTOS, todos, UFS_BRASIL, problemasDeComissao } = require('../../utils/parametros_catalogo');
const parametrosWeb = require('../../utils/parametros_web');
const parametrosRanque = require('../../utils/parametros_ranque');
const transacaoVenda = require('../../services/fiscal/tributacao/transacao_venda');
const statusEmpresa = require('../../services/parametro/status_empresa');
const { textoBanco } = require('../../utils/texto_banco');
const crmParametros = require('../../services/parametro/crm_parametros');
const notaDebitoParametros = require('../../services/vendas/nota_debito_antecipacao/parametros');
const pedagogicoParametros = require('../../services/parametro/pedagogico_parametros');
const documentoParametros = require('../../services/parametro/documento_parametros');
const perfilNegocio = require('../../services/parametro/perfil_negocio');
const modulosCliente = require('../../utils/modulos_cliente');
const parametrosCadastro = require('../../services/fiscal/darf_cbs/parametros');

/*
 * Tela Parâmetros > Parâmetros do sistema (SAX Web): parâmetros do desktop usados pelas telas do SAX Web, por
 * assunto (Clientes, Fornecedores...), com o rótulo e a explicação de cada um (catálogo em utils/parametros_catalogo.js).
 *
 *   GET /parametros_sistema                  catálogo por assunto, valores do sistema e de cada empresa
 *   GET /parametros_sistema/empresa/:filial  catálogo "por empresa" e os valores de uma empresa
 *   PUT /parametros_sistema/sistema          grava os parâmetros do sistema   (076.01 - Parâmetros do sistema)
 *   PUT /parametros_sistema/empresa/:filial  grava os parâmetros da empresa   (315.03 - Empresas > Alterar)
 * Como no desktop, os "para todas as empresas" ficam na tela Parâmetros do sistema e os "por empresa" em
 * Empresas > Parâmetros da empresa (aba Regras das telas).
 * (/parametros_clientes continua respondendo pelo mesmo controller.)
 *
 * Os valores ficam nas mesmas tabelas do desktop (principal.parametros e principal.empresas): mudar aqui vale
 * também no SAX desktop. Os só do SAX Web ficam em principal.empresa_parametros (por empresa) e
 * principal.parametros_web (para todas as empresas, utils/parametros_web.js). Os do CRM ficam em principal.crm_parametros
 * (por empresa, services/parametro/crm_parametros.js); os do Pedagógico, em pedagogico.parametro (por empresa,
 * services/parametro/pedagogico_parametros.js). Os Parâmetros de Ranque de Vendas ficam nas
 * tabelas do desktop principal.parametros_ranquevendas e _transacao (utils/parametros_ranque.js). Toda alteração entra no log de alterações (Parâmetros > Log de usuário).
 */

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

/** Módulos dos assuntos (`modulo` no catálogo) que a empresa não tem liberados. */
async function modulosDesligados(assuntos) {
	const nomes = [...new Set(Object.values(assuntos).map((a) => a.modulo).filter(Boolean))];
	const ligados = await Promise.all(nomes.map((m) => modulosCliente.ativo(m).catch(() => false)));
	return new Set(nomes.filter((_, i) => !ligados[i]));
}

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor';
const PERMISSOES = {
	sistema: { codigo: '076.01', acao: 'alterar os parâmetros do sistema', item: '076 - Parâmetros do sistema &gt; Marcar Acessar (076.01)' },
	empresa: { codigo: '315.03', acao: 'alterar os parâmetros das empresas', item: '315 - Cadastro/parâmetros de empresas &gt; Marcar Alterar (315.03)' },
};

async function permitido(req, res, p) {
	if (req.supervisor === 'S' || await helper.verificarPermissao(p.codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.item}</small>` });
	return false;
}

const catalogo = (cat) => Object.entries(cat).map(([chave, { valores, tabela, coluna, numero, ...d }]) => ({ chave, ...d, opcoes: d.opcoes || (d.tipo === 'sn' ? { S: 'Sim', N: 'Não' } : undefined) }));

/** Data do banco ou da tela como AAAA-MM-DD ('' quando vazia ou inválida). */
function dataIso(v) {
	if (v === null || v === undefined || v === '') return '';
	const t = v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) ? t : '';
}

/** Valor legível para o log (rótulo da opção, moeda com vírgula). */
// Sim/Não lido do banco: S/N ou, quando o catálogo define "valores" (ex.: 'True'/'False'), o texto do desktop
// (vazioSim: em branco vale Sim, como o desktop lê o campo — ex.: ESTOQUE_ZERADO só bloqueia com 'N')
const ehSim = (def, v) => (def.vazioSim && String(v ?? '').trim() === '') || String(v ?? '').toUpperCase() === String(def.valores ? def.valores.S : 'S').toUpperCase();

function legivel(def, v) {
	if (def.tipo === 'sn') return ehSim(def, v) ? 'Sim' : 'Não';
	if (def.tipo === 'lista') return def.opcoes[v] ?? v;
	if (def.tipo === 'moeda') return Number(v || 0).toFixed(2).replace('.', ',');
	if (def.tipo === 'percentual') return `${Number(v || 0).toFixed(2).replace('.', ',').replace(/,?0+$/, '') || '0'}%`;
	if (def.tipo === 'texto') return textoBanco(v);
	if (def.tipo === 'transacoes_ranque') return parametrosRanque.listaTransacoes(v).map((x) => x.replace('-', '/')).join(', ') || 'Todas as de venda';
	if (def.tipo === 'data') return dataIso(v) ? dataIso(v).split('-').reverse().join('/') : '';
	if (def.tipo === 'transacao' || def.tipo === 'serie' || def.tipo === 'tipo_recebimento' || def.tipo === 'cadastro') return Number(v) > 0 ? String(Number(v)) : 'Em branco';
	if (def.tipo === 'status') return Number(v) > 0 ? String(Number(v)) : 'Nenhum';
	if (def.tipo === 'etiqueta_modelo') return Number(v) > 0 ? String(Number(v)) : (def.etiqueta && def.etiqueta.padraoTexto) || 'Modelo padrão de faturamento';
	if (def.tipo === 'status_lista') return listaCodigos(v).length ? listaCodigos(v).join(', ') : 'Todos os status';
	if (def.tipo === 'campos_ordem') return listaCampos(def, v).map((k) => def.opcoes[k]).join(', ') || 'Padrão';
	if (def.tipo === 'crm_vinculo') return crmParametros.legivel(v);
	if (def.tipo === 'ped_vinculo') return pedagogicoParametros.legivel(v);
	if (def.vazio && (v === null || v === undefined || v === '')) return 'Em branco';
	return v === null || v === undefined ? '' : String(v);
}

/** Códigos de uma lista "1,3,5" (ou array), sem repetidos, em ordem. */
function listaCodigos(v) {
	const itens = Array.isArray(v) ? v : String(v ?? '').split(',');
	return [...new Set(itens.map((x) => Number(String(x).trim())).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
}

/** Chaves de uma lista ordenada de campos (tipo 'campos_ordem', "placa,motorista" ou array): só as do catálogo, sem repetir, na ordem. */
function listaCampos(def, v) {
	const itens = Array.isArray(v) ? v : String(v ?? '').split(',');
	return [...new Set(itens.map((x) => String(x).trim()).filter((k) => Object.prototype.hasOwnProperty.call(def.opcoes || {}, k)))];
}

/** Origem e unidade do modelo de etiqueta de um parâmetro (padrão: faturamento, qualquer unidade). */
const etiquetaDe = (def) => ({ origem: 'FATURAMENTO', unidade: null, padraoTexto: 'Modelo padrão de faturamento', ...(def.etiqueta || {}) });

/*
 * Parâmetro secreto (`segredo: true` no catálogo, ex.: chave da API do Google Maps): nunca volta inteiro para a tela nem
 * para o log; vai mascarado (só os 4 últimos caracteres). A tela devolve a máscara quando o usuário não mexeu no campo, e
 * a máscara não é gravada (fica o valor que já estava).
 */
const MASCARA = '••••••••';
const mascarar = (v) => {
	const t = v === null || v === undefined ? '' : String(v).trim();
	return t ? `${MASCARA}${t.slice(-4)}` : '';
};
const ehMascara = (v) => String(v ?? '').startsWith(MASCARA);
/** Valores com os segredos mascarados (para a tela e para o log). */
const semSegredos = (cat, linha) => Object.fromEntries(Object.entries(linha).map(([k, v]) => [k, cat[k] && cat[k].segredo ? mascarar(v) : v]));

/** Valida o corpo pelo catálogo; devolve { valores, problemas } só com as chaves conhecidas que vieram. */
function validar(cat, body) {
	const valores = {};
	const problemas = [];
	for (const [chave, def] of Object.entries(cat)) {
		if (body[chave] === undefined) continue;
		// Segredo não alterado (a tela devolveu a máscara): mantém o gravado
		if (def.segredo && ehMascara(body[chave])) continue;
		let v = body[chave];
		if (def.tipo === 'sn') {
			v = String(v).toUpperCase();
			if (!['S', 'N'].includes(v)) { problemas.push(`${def.rotulo}: use Sim ou Não`); continue; }
			if (def.valores) v = def.valores[v];
		} else if (def.tipo === 'lista') {
			v = String(v);
			if (!Object.prototype.hasOwnProperty.call(def.opcoes, v)) { problemas.push(`${def.rotulo}: opção inválida`); continue; }
		} else if (def.tipo === 'texto' && def.formato === 'ufs') {
			// Siglas de UF separadas por vírgula (ou espaço/ponto e vírgula): conferidas, sem repetir, em maiúsculas
			const itens = String(v ?? '').split(/[^A-Za-z]+/).map((u) => u.trim().toUpperCase()).filter(Boolean);
			const invalidas = itens.filter((u) => !UFS_BRASIL.includes(u));
			if (invalidas.length) { problemas.push(`${def.rotulo}: UF inválida (${[...new Set(invalidas)].join(', ')})`); continue; }
			v = [...new Set(itens)].join(', ');
			if (v.length > (def.max || 255)) { problemas.push(`${def.rotulo}: até ${def.max || 255} caracteres`); continue; }
		} else if (def.tipo === 'texto' && def.formato === 'contas_contabeis') {
			// Códigos reduzidos do plano contábil separados por vírgula (conferidos em gravarEmpresa), sem repetir; vazio = nenhuma
			const itens = String(v ?? '').split(/[\s,;]+/).filter(Boolean);
			if (itens.some((x) => !/^\d{1,9}$/.test(x))) { problemas.push(`${def.rotulo}: informe os códigos reduzidos das contas separados por vírgula (ex.: 13, 45)`); continue; }
			const codigos = [...new Set(itens.map(Number))].filter((n) => n > 0);
			if (codigos.length > 50) { problemas.push(`${def.rotulo}: no máximo 50 contas`); continue; }
			v = codigos.join(', ');
			if (v.length > (def.max || 255)) { problemas.push(`${def.rotulo}: até ${def.max || 255} caracteres`); continue; }
		} else if (def.tipo === 'texto' && def.formato === 'host') {
			// Só o endereço (IP ou nome do computador): http://, porta e caminho ficam de fora
			v = String(v ?? '').trim();
			if (v && !/^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(v)) { problemas.push(`${def.rotulo}: informe só o IP ou o nome do computador, sem "http://" e sem a porta (ex.: 192.168.0.20)`); continue; }
			if (v.length > (def.max || 255)) { problemas.push(`${def.rotulo}: até ${def.max || 255} caracteres`); continue; }
		} else if (def.tipo === 'texto' && def.formato === 'sigla') {
			// Só letras e números sem acento (entra em nome de arquivo); vazio = sem sigla
			v = String(v ?? '').trim();
			if (v && !/^[A-Za-z0-9]+$/.test(v)) { problemas.push(`${def.rotulo}: use só letras e números, sem espaço nem acento`); continue; }
			if (v.length > (def.max || 255)) { problemas.push(`${def.rotulo}: até ${def.max || 255} caracteres`); continue; }
		} else if (def.tipo === 'texto' && def.formato === 'cfop_entrada') {
			// CFOP de entrada como o desktop grava (1.353); vazio = nenhum
			const c = String(v ?? '').trim();
			if (c && !/^[123]\.?\d{3}$/.test(c)) { problemas.push(`${def.rotulo}: informe um CFOP de entrada, como 1.353`); continue; }
			v = c && `${c[0]}.${c.slice(-3)}`;
		} else if (def.tipo === 'texto' && def.formato === 'emails') {
			// Até 5 e-mails separados por ";" (e-mails adicionais dos alertas da CBS): os inválidos vão listados no 422
			const r = require('../../services/fiscal/painel_cbs/email').validarAdicionais(v, def.rotulo);
			if (r.erro) { problemas.push(r.erro); continue; }
			v = r.valor;
			if (v.length > (def.max || 255)) { problemas.push(`${def.rotulo}: até ${def.max || 255} caracteres`); continue; }
		} else if (def.tipo === 'texto') {
			v = String(v ?? '').trim();
			if (v.length > (def.max || 255)) { problemas.push(`${def.rotulo}: até ${def.max || 255} caracteres`); continue; }
		} else if (def.tipo === 'data') {
			// Data (AAAA-MM-DD); vazio = sem data (NULL)
			if (v === null || String(v).trim() === '') v = null;
			else if (!dataIso(v)) { problemas.push(`${def.rotulo}: informe uma data válida`); continue; }
			else v = dataIso(v);
		} else if (def.tipo === 'transacao' || def.tipo === 'serie') {
			// Código de transações ou de séries da empresa (conferido em gravarEmpresa); vazio ou 0 = em branco (NULL)
			v = v === null || String(v).trim() === '' ? 0 : Number(v);
			if (!Number.isInteger(v) || v < 0 || v > def.max) { problemas.push(`${def.rotulo}: escolha ${def.tipo === 'serie' ? 'uma série' : 'uma transação'} da lista`); continue; }
			if (v === 0) v = null;
		} else if (def.tipo === 'status') {
			// Um status (publico.cad_status, conferido em gravarEmpresa); vazio ou 0 = nenhum (0, como o desktop grava)
			v = v === null || String(v).trim() === '' ? 0 : Number(v);
			if (!Number.isInteger(v) || v < 0 || v > def.max) { problemas.push(`${def.rotulo}: escolha um status da lista`); continue; }
		} else if (def.tipo === 'tipo_recebimento') {
			// Código de um tipo de recebimento com a integração do PIX (conferido em gravarEmpresa); vazio ou 0 = em branco (NULL)
			v = v === null || String(v).trim() === '' ? 0 : Number(v);
			if (!Number.isInteger(v) || v < 0 || v > def.max) { problemas.push(`${def.rotulo}: escolha um tipo de recebimento da lista`); continue; }
			if (v === 0) v = null;
		} else if (def.tipo === 'cadastro') {
			// Código de um cadastro (lista em services/fiscal/darf_cbs/parametros.js, conferido ao gravar); vazio ou 0 = em branco (NULL, ou 0 com
			// `zero: true`, para a coluna do desktop que não aceita nulo)
			v = v === null || String(v).trim() === '' ? 0 : Number(v);
			if (!Number.isInteger(v) || v < 0 || v > def.max) { problemas.push(`${def.rotulo}: escolha um item da lista`); continue; }
			if (v === 0 && !def.zero) v = null;
		} else if (def.tipo === 'crm_vinculo' || def.tipo === 'ped_vinculo') {
			// Código de um cadastro do CRM ou do Pedagógico (conferido em gravarEmpresa); vazio ou 0 = em branco (NULL)
			v = v === null || String(v).trim() === '' ? 0 : Number(v);
			if (!Number.isInteger(v) || v < 0 || v > 999999999) { problemas.push(`${def.rotulo}: escolha um item da lista`); continue; }
		} else if (def.tipo === 'etiqueta_modelo') {
			// Código de um modelo de etiqueta de faturamento (conferido em gravarEmpresa); vazio ou 0 = o padrão (NULL)
			v = v === null || String(v).trim() === '' ? 0 : Number(v);
			if (!Number.isInteger(v) || v < 0 || v > def.max) { problemas.push(`${def.rotulo}: escolha um modelo da lista`); continue; }
			if (v === 0) v = null;
		} else if (def.tipo === 'transacoes_ranque') {
			// "empresa-transação" separados por vírgula (conferidas em parametros_ranque.problemas); vazio = todas
			const itens = parametrosRanque.listaTransacoes(v);
			if (itens.some((x) => !/^\d{1,9}-\d{1,9}$/.test(x))) { problemas.push(`${def.rotulo}: escolha as transações da lista`); continue; }
			if (itens.length > (def.max || 500)) { problemas.push(`${def.rotulo}: no máximo ${def.max || 500} transações`); continue; }
			v = itens.join(',');
		} else if (def.tipo === 'campos_ordem') {
			// Campos escolhidos, na ordem (ex.: os do ticket da pesagem); vazio = o padrão do catálogo
			const itens = (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean);
			const campos = listaCampos(def, itens);
			if (campos.length !== itens.length) { problemas.push(`${def.rotulo}: escolha os campos da lista, sem repetir`); continue; }
			v = campos.join(',');
			if (v.length > (def.max || 500)) { problemas.push(`${def.rotulo}: campos demais`); continue; }
		} else if (def.tipo === 'status_lista') {
			// Códigos de status (conferidos em gravarEmpresa); vazio = todos os status
			const itens = Array.isArray(v) ? v : String(v ?? '').split(',').filter((x) => String(x).trim() !== '');
			const codigos = listaCodigos(itens);
			if (codigos.length !== new Set(itens.map((x) => String(x).trim())).size) { problemas.push(`${def.rotulo}: escolha os status da lista`); continue; }
			if (codigos.length > (def.max || 100)) { problemas.push(`${def.rotulo}: no máximo ${def.max || 100} status`); continue; }
			v = codigos.join(',');
		} else if (def.vazio && (v === null || String(v).trim() === '')) {
			// Número que aceita ficar em branco (`vazio: true` no catálogo): NULL é diferente de 0
			v = null;
		} else {
			v = Number(v === '' || v === null ? 0 : v);
			if (!Number.isFinite(v) || v < def.min || v > def.max || (def.tipo === 'numero' && !Number.isInteger(v))) { problemas.push(`${def.rotulo}: informe um valor entre ${def.min} e ${def.max}`); continue; }
			// moeda e percentual (ex.: 3,5%): duas casas
			if (def.tipo === 'moeda' || def.tipo === 'percentual') v = Math.round(v * 100) / 100;
		}
		valores[chave] = v;
	}
	return { valores, problemas };
}

/** Código da empresa vindo da tela (pode vir codificado quando COD_HASHED=1). */
const filialDe = (v) => (/^\d+$/.test(String(v)) ? Number(v) : Number(helper.verificarDecodificarPk(v)) || 0);

/**
 * Texto de coluna binária (`binario: true` no catálogo, ex.: MENS_TEC) no formato do SAX desktop, que grava e lê em
 * latin1; travessão, aspas curvas e reticências viram os sinais comuns, e o que não existe em latin1 vira "?".
 */
const paraBinario = (v) => Buffer.from(String(v).replace(/[\u2013\u2014]/g, '-').replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'")
	.replace(/\u2026/g, '...').replace(/\u2022/g, '-').replace(/\P{ASCII}/gu, (c) => (c.codePointAt(0) > 255 ? '?' : c)), 'latin1');

/** Valores normalizados pelo catálogo (S/N, opção da lista ou número). */
const normalizar = (cat, linha) => Object.fromEntries(Object.entries(cat).map(([k, d]) => {
	const v = linha[k];
	if (d.tipo === 'sn') return [k, ehSim(d, v) ? 'S' : 'N'];
	if (d.tipo === 'lista') return [k, v === null || v === undefined || !Object.prototype.hasOwnProperty.call(d.opcoes, String(v)) ? Object.keys(d.opcoes)[0] : String(v)];
	if (d.tipo === 'texto') return [k, textoBanco(v).trim()];
	if (d.tipo === 'data') return [k, dataIso(v)];
	if (d.tipo === 'status_lista') return [k, listaCodigos(v).join(',')];
	if (d.tipo === 'campos_ordem') return [k, listaCampos(d, v).join(',')];
	if (d.tipo === 'transacoes_ranque') return [k, parametrosRanque.listaTransacoes(v).join(',')];
	if (d.vazio && (v === null || v === undefined || String(v).trim() === '')) return [k, null];
	return [k, Number(v) || 0];
}));

/** Assuntos com o catálogo de um nível (só os que têm parâmetros nele). */
const assuntosDo = (nivel) => Object.entries(ASSUNTOS).filter(([, a]) => Object.keys(a[nivel] || {}).length)
	.map(([chave, a]) => ({ chave, rotulo: a.rotulo, icone: a.icone, [nivel]: catalogo(a[nivel]) }));

const rotulos = (cat) => Object.fromEntries(Object.entries(cat).map(([k, d]) => [k, d.rotulo]));
const paraLog = (cat, linha) => Object.fromEntries(Object.entries(cat).map(([k, d]) => [k, d.segredo ? mascarar(linha[k]) : legivel(d, linha[k])]));

/*
 * Parâmetros só do SAX Web, por empresa (catálogo com tabela: 'empresa_parametros' — ex.: os das Cotações): ficam na
 * tabela empresa_parametros (uma linha por empresa, empresa_id = FILIAL), não em principal.empresas. Sem linha gravada
 * vale o `padrao` do catálogo.
 */
const ehWeb = (d) => d && d.tabela === 'empresa_parametros';
const chavesWeb = (cat) => Object.keys(cat).filter((k) => ehWeb(cat[k]));

/*
 * Listas de status por empresa (tipo 'status_lista', `tabela` empresa_param_status_separacao ou
 * empresa_param_status_conferencia; services/parametro/status_empresa.js): uma linha por status escolhido, a mesma
 * lista que Empresas > Parâmetros da empresa > aba do aplicativo grava pelo POST /empresa_parametros. Lista vazia =
 * todos os status.
 */
const ehStatusLista = (d) => d && d.tipo === 'status_lista' && statusEmpresa.NOMES.includes(d.tabela);
const chavesStatus = (cat) => Object.keys(cat).filter((k) => ehStatusLista(cat[k]));
const bancoPublico = () => `${require('../../utils/banco_empresa').prefixo() || 'homologacao'}_publico`;

/** Função filial -> { chave: valor } com os parâmetros só da web das empresas informadas. */
async function valoresWeb(cat, listaFiliais) {
	const chaves = chavesWeb(cat);
	const colunas = chaves.length ? await parametrosCliente.colunasExistentes('empresa_parametros', chaves) : [];
	const mapa = new Map();
	if (colunas.length && listaFiliais.length) {
		const linhas = await consultar(`SELECT empresa_id, ${colunas.join(', ')} FROM empresa_parametros WHERE empresa_id IN (:filiais)`, { filiais: listaFiliais });
		for (const l of linhas) mapa.set(Number(l.empresa_id), l);
	}
	// Uma leitura por tabela de status (Map filial -> códigos)
	const status = new Map();
	for (const k of chavesStatus(cat)) {
		if (!status.has(cat[k].tabela)) status.set(cat[k].tabela, await statusEmpresa.ler(cat[k].tabela, listaFiliais));
	}
	const crm = await crmParametros.ler(cat, listaFiliais);
	const pedagogico = await pedagogicoParametros.ler(cat, listaFiliais);
	const documento = await documentoParametros.ler(cat, listaFiliais);
	const perfil = await perfilNegocio.ler(cat, listaFiliais);
	return (filial) => ({
		...perfil(filial),
		...crm(filial),
		...pedagogico(filial),
		...documento(filial),
		...Object.fromEntries(chaves.map((k) => {
			const l = mapa.get(Number(filial));
			return [k, l && l[k] !== undefined && l[k] !== null ? l[k] : (cat[k].padrao ?? null)];
		})),
		...Object.fromEntries(chavesStatus(cat).map((k) => [k, (status.get(cat[k].tabela).get(Number(filial)) || []).join(',')])),
	});
}

/** `opcoes` dos parâmetros 'status_lista': os status ativos (publico.cad_status) e os gravados, mesmo inativos. */
async function comOpcoesDeStatus(assuntos, valores) {
	const tem = assuntos.some((a) => (a.empresa || []).some((c) => c.tipo === 'status_lista' || c.tipo === 'status'));
	if (!tem) return assuntos;
	const lista = await consultar(`SELECT CODIGO codigo, DESCRICAO descricao, SITUACAO situacao FROM ${bancoPublico()}.cad_status ORDER BY DESCRICAO`).catch(() => []);
	return assuntos.map((a) => ({
		...a,
		empresa: (a.empresa || []).map((c) => {
			if (c.tipo !== 'status_lista' && c.tipo !== 'status') return c;
			const atuais = listaCodigos(valores && valores[c.chave]);
			// 'status' (um só): "Nenhum" (0) primeiro
			const opcoes = c.tipo === 'status' ? { 0: 'Nenhum' } : {};
			for (const st of lista) {
				const d = st;
				const ativo = String(d.situacao ?? 'True') !== 'False';
				if (ativo || atuais.includes(Number(d.codigo))) opcoes[d.codigo] = `${d.codigo} - ${d.descricao}${ativo ? '' : ' (inativo)'}`;
			}
			atuais.filter((x) => !opcoes[x]).forEach((x) => { opcoes[x] = `${x} - status que não existe mais (${c.tipo === 'status' ? 'escolha outro' : 'retire da lista'})`; });
			return { ...c, opcoes };
		}),
	}));
}

/**
 * Parâmetros do tipo 'tipo_recebimento' (PIX dinâmico do SAX PDV): `opcoes` com os tipos de recebimento ativos desta
 * empresa (ou sem empresa) que têm o PIX do Sicredi ou um convênio de cobrança ativo do Sicoob, Inter ou Itaú, mais
 * "Em branco" (0) e o gravado, mesmo que não sirva mais.
 */
async function tiposRecebimentoPix(filial) {
	const { QueryTypes } = require('sequelize');
	const db = require('../../databases/sq_principal');
	const fin = `${require('../../utils/banco_empresa').prefixo()}_financeiro`;
	const consultar = (sql) => db.query(sql, { type: QueryTypes.SELECT, replacements: { filial } }).catch(() => []);
	const sicredi = await consultar(`SELECT CODIGO, TRIM(NOME) NOME FROM ${fin}.tip_rece WHERE ATIVO = 'S' AND (FILIAL = :filial OR IFNULL(FILIAL, 0) = 0)
		AND TRIM(IFNULL(PIX_SICREDI_CLIENT_ID, '')) <> '' ORDER BY NOME`);
	const convenios = await consultar(`SELECT T.CODIGO, TRIM(T.NOME) NOME, C.BANCO FROM ${fin}.tip_rece T JOIN ${fin}.cobranca_convenio C ON C.TIPO_RECEBIMENTO_ID = T.CODIGO
		WHERE T.ATIVO = 'S' AND C.ATIVO = 'S' AND C.BANCO IN ('756', '077', '341') AND (T.FILIAL = :filial OR IFNULL(T.FILIAL, 0) = 0) ORDER BY T.NOME`);
	const bancos = { 756: 'Sicoob', '077': 'Inter', 341: 'Itaú' };
	const lista = [...sicredi.map((r) => ({ codigo: Number(r.CODIGO), nome: `${r.NOME} (PIX Sicredi)` })),
		...convenios.map((r) => ({ codigo: Number(r.CODIGO), nome: `${r.NOME} (${bancos[String(r.BANCO).trim()] || r.BANCO})` }))];
	return [...new Map(lista.map((x) => [x.codigo, x])).values()];
}

async function comOpcoesDeTipoRecebimento(assuntos, filial, valores) {
	const tem = assuntos.some((a) => (a.empresa || []).some((c) => c.tipo === 'tipo_recebimento'));
	if (!tem) return assuntos;
	const lista = await tiposRecebimentoPix(filial);
	const base = { 0: 'Em branco (QR Code estático com a chave da conta)', ...Object.fromEntries(lista.map((t) => [t.codigo, `${t.codigo} - ${t.nome}`])) };
	return assuntos.map((a) => ({
		...a,
		empresa: (a.empresa || []).map((c) => {
			if (c.tipo !== 'tipo_recebimento') return c;
			const atual = Number(valores && valores[c.chave]) || 0;
			const opcoes = { ...base };
			if (atual && !opcoes[atual]) opcoes[atual] = `${atual} - tipo sem integração do PIX (escolha outro)`;
			return { ...c, opcoes };
		}),
	}));
}

/**
 * Parâmetros do tipo 'transacao' (etapa 6 do cálculo de impostos): `opcoes` com as transações de saída para cliente,
 * ativas, de venda/outras saídas/transferência da empresa (transacao_venda.js), "Em branco" (0) e a gravada, mesmo que
 * não sirva mais, para a tela mostrar o valor atual. Sem `opcoes` a tela desenha um campo numérico.
 */
async function comOpcoesDeTransacao(assuntos, filial, valores) {
	const temTransacao = assuntos.some((a) => (a.empresa || []).some((c) => c.tipo === 'transacao' || c.tipo === 'serie'));
	if (!temTransacao) return assuntos;
	const lista = await transacaoVenda.listar(null, filial);
	const opcoesBase = { 0: 'Em branco (o vendedor escolhe a transação)', ...Object.fromEntries(lista.map((t) => [t.codigo, `${t.codigo} - ${t.nome}`])) };
	// Nota de débito de antecipação: só as transações marcadas como nota de débito e as séries de NF-e da empresa
	const usa = (f) => assuntos.some((a) => (a.empresa || []).some(f));
	const deNotaDebito = usa((c) => c.transacao === 'nota_debito') ? await notaDebitoParametros.transacoes(filial) : [];
	const series = usa((c) => c.tipo === 'serie') ? await notaDebitoParametros.series(filial) : [];
	const opcoesNotaDebito = { 0: 'Em branco (falta configurar)', ...Object.fromEntries(deNotaDebito.map((t) => [t.codigo, `${t.codigo} - ${t.nome}`])) };
	const opcoesSerie = { 0: 'Em branco (falta configurar)', ...Object.fromEntries(series.map((x) => [x.codigo, `${x.codigo} - ${x.nome}`])) };
	return assuntos.map((a) => ({
		...a,
		empresa: (a.empresa || []).map((c) => {
			if (c.tipo === 'serie') {
				const atual = Number(valores && valores[c.chave]) || 0;
				const opcoes = { ...opcoesSerie };
				if (atual && !opcoes[atual]) opcoes[atual] = `${atual} - série que não serve mais (escolha outra)`;
				return { ...c, opcoes };
			}
			if (c.tipo !== 'transacao') return c;
			const atual = Number(valores && valores[c.chave]) || 0;
			const opcoes = { ...(c.transacao === 'nota_debito' ? opcoesNotaDebito : opcoesBase) };
			if (atual && !opcoes[atual]) opcoes[atual] = `${atual} - transação que não serve mais (escolha outra)`;
			return { ...c, opcoes };
		}),
	}));
}

/**
 * Parâmetros do tipo 'etiqueta_modelo' (imprimir etiquetas ao faturar): `opcoes` com os modelos de etiqueta de
 * faturamento ativos de todas as empresas ou desta (Parâmetros > Configurações de etiquetas), "Modelo padrão" (0) e o
 * gravado, mesmo inativo, para a tela mostrar o valor atual.
 */
async function comOpcoesDeEtiqueta(assuntos, filial, valores) {
	const tem = assuntos.some((a) => (a.empresa || []).some((c) => c.tipo === 'etiqueta_modelo'));
	if (!tem) return assuntos;
	const modelosEtiqueta = require('../../services/etiquetas/modelos');
	const cache = new Map();
	// Uma lista por origem/unidade do parâmetro (faturamento; pedido por volume na separação)
	const opcoesDe = async (def) => {
		const { origem, unidade, padraoTexto } = etiquetaDe(def);
		const chave = `${origem}|${unidade || ''}`;
		if (!cache.has(chave)) {
			const { data } = await modelosEtiqueta.listar({ origem, ...(unidade ? { unidade } : {}), ativo: 'S', filial }).catch(() => ({ data: [] }));
			const lista = (data || []).filter((m) => !unidade || m.unidade === unidade);
			const padrao = lista.find((m) => m.padrao === 'S' && Number(m.filial) === Number(filial)) || lista.find((m) => m.padrao === 'S' && !m.filial);
			cache.set(chave, {
				0: `${padraoTexto}${padrao ? ` (hoje: ${padrao.nome})` : ''}`,
				...Object.fromEntries(lista.map((m) => [m.id, `${m.id} - ${m.nome}${m.filial ? '' : ' (todas as empresas)'}`])),
			});
		}
		return cache.get(chave);
	};
	const saida = [];
	for (const a of assuntos) {
		const empresa = [];
		for (const c of a.empresa || []) {
			if (c.tipo !== 'etiqueta_modelo') { empresa.push(c); continue; }
			const atual = Number(valores && valores[c.chave]) || 0;
			const opcoes = { ...(await opcoesDe(c)) };
			if (atual && !opcoes[atual]) opcoes[atual] = `${atual} - modelo inativo ou de outro tipo (vale o padrão; escolha outro)`;
			empresa.push({ ...c, opcoes });
		}
		saida.push({ ...a, empresa });
	}
	return saida;
}

module.exports.index = async function (req, res) {
	try {
		const EMPRESA = todos('empresa');
		const colunasEmpresa = await parametrosCliente.colunasExistentes('empresas', Object.keys(EMPRESA));
		const [sistema, empresas, login] = await Promise.all([
			parametrosCliente.sistema(),
			consultar(`SELECT FILIAL filial, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(RAZAO_SOCIAL) razao_social, CNPJ cnpj, COALESCE(ATIVO, 'S') ativo
				${colunasEmpresa.length ? ', ' + colunasEmpresa.join(', ') : ''} FROM empresas ORDER BY COALESCE(ATIVO, 'S') = 'N', FILIAL`),
			parametrosCliente.empresaDoLogin(),
		]);
		const web = await valoresWeb(EMPRESA, empresas.map((e) => Number(e.filial)));
		const SISTEMA = todos('sistema');
		const webSistema = await parametrosWeb.ler(SISTEMA);
		const ranque = await parametrosRanque.ler(SISTEMA);
		const opcoesRanque = await parametrosRanque.opcoesTransacoes(ranque.ranque_transacoes);
		// Lista de transações do ranque: as opções vêm do banco (venda e devolução de todas as empresas)
		const comOpcoes = (lista) => lista.map((c) => (c.tipo === 'transacoes_ranque' ? { ...c, opcoes: opcoesRanque } : c));
		const valoresSistema = normalizar(SISTEMA, { ...sistema, ...webSistema, ...ranque });
		// Assunto de um módulo contratado (ex.: Shopping) só com o módulo liberado
		const semModulo = await modulosDesligados(ASSUNTOS);
		res.json({
			assuntos: await parametrosCadastro.comOpcoes(await pedagogicoParametros.semAssuntoSeAusente(Object.entries(ASSUNTOS).filter(([, a]) => !semModulo.has(a.modulo)).map(([chave, a]) => ({
				chave, rotulo: a.rotulo, icone: a.icone, sistema: comOpcoes(catalogo(a.sistema || {})), empresa: catalogo(a.empresa || {}),
			}))), null, valoresSistema, 'sistema'),
			sistema: valoresSistema,
			empresas: empresas.map((e) => ({
				filial: e.filial, nome: e.nome_fantasia || e.razao_social, razao_social: e.razao_social, cnpj: e.cnpj, ativo: e.ativo,
				valores: normalizar(EMPRESA, { ...e, ...web(e.filial) }),
			})),
			filial_login: login ? login.filial : null,
		});
	} catch (erro) {
		console.error('Parâmetros de clientes:', erro);
		res.status(500).json({ message: 'Não foi possível carregar os parâmetros agora.' });
	}
};

module.exports.empresa = async function (req, res) {
	try {
		const cat = todos('empresa');
		const filial = filialDe(req.params.filial);
		// Só as empresas liberadas ao usuário (Liberação de filial) e ao token da API
		if (!(await require('../../services/parametro/empresa').liberada(req, filial))) return res.status(404).json({ message: 'Empresa não encontrada ou não liberada para você.' });
		const colunas = await parametrosCliente.colunasExistentes('empresas', Object.keys(cat));
		const [linha] = await consultar(`SELECT FILIAL filial, TRIM(NOME_FANTASIA) nome, TRIM(RAZAO_SOCIAL) razao_social${colunas.length ? ', ' + colunas.join(', ') : ''} FROM empresas WHERE FILIAL = :filial`, { filial });
		if (!linha) return res.status(404).json({ message: 'Empresa não encontrada.' });
		const login = await parametrosCliente.empresaDoLogin();
		const web = await valoresWeb(cat, [filial]);
		res.json({
			assuntos: await pedagogicoParametros.comOpcoes(await pedagogicoParametros.semAssuntoSeAusente(await crmParametros.comOpcoes(await comOpcoesDeStatus(await comOpcoesDeEtiqueta(await comOpcoesDeTipoRecebimento(await parametrosCadastro.comOpcoes(await comOpcoesDeTransacao(assuntosDo('empresa'), filial, web(filial)), filial, web(filial)), filial, web(filial)), filial, web(filial)), { ...linha, ...web(filial) }), filial, web(filial))), web(filial)),
			filial: linha.filial, nome: linha.nome || linha.razao_social,
			valores: semSegredos(cat, normalizar(cat, { ...linha, ...web(filial) })), filial_login: login ? login.filial : null,
			// Endereço que a pessoa cola no Claude ou no ChatGPT (null: assistentes de IA desligados neste servidor)
			assistente_endereco: assistente.ligado() ? assistente.recurso() : null,
		});
	} catch (erro) {
		console.error('Parâmetros da empresa:', erro);
		res.status(500).json({ message: 'Não foi possível carregar os parâmetros da empresa agora.' });
	}
};

module.exports.gravarSistema = async function (req, res) {
	try {
		if (!(await permitido(req, res, PERMISSOES.sistema))) return;
		const cat = todos('sistema');
		const { valores, problemas } = validar(cat, req.body || {});
		// Comissões: combinações que o desktop não grava (ex.: por faturamento + manual "M"; ver o catálogo, assunto Comissões)
		if (['TIPO_PGTO_COMIS', 'LIBER_COMIS', 'PERIODO_COMISSAO_FAIXA_VALORES'].some((k) => valores[k] !== undefined)) {
			problemas.push(...problemasDeComissao({ ...(await parametrosCliente.sistema()), ...valores }));
		}
		// Avaliação de fornecedores: sem o "Início do cálculo" nada é coletado nem calculado (a listagem ficava vazia sem aviso)
		if (['avaliacao_fornecedor_ativa', 'avaliacao_fornecedor_inicio'].some((k) => valores[k] !== undefined) && cat.avaliacao_fornecedor_ativa) {
			const atuais = (await parametrosWeb.existe()) ? await parametrosWeb.ler(cat) : {};
			const ativa = valores.avaliacao_fornecedor_ativa !== undefined ? valores.avaliacao_fornecedor_ativa : atuais.avaliacao_fornecedor_ativa;
			const inicio = valores.avaliacao_fornecedor_inicio !== undefined ? valores.avaliacao_fornecedor_inicio : atuais.avaliacao_fornecedor_inicio;
			if (String(ativa || '').toUpperCase() === 'S' && !dataIso(inicio)) {
				problemas.push(`${cat.avaliacao_fornecedor_inicio.rotulo}: informe a data para ligar a avaliação de fornecedores (sem ela nada é calculado)`);
			}
		}
		// Os do desktop vão para principal.parametros; os só da web (tabela: 'parametros_web'), para parametros_web
		const web = Object.fromEntries(Object.entries(valores).filter(([k]) => parametrosWeb.ehWeb(cat[k])));
		// Parâmetros de Ranque de Vendas: tabelas próprias do desktop (parametros_ranquevendas e _transacao)
		const ranque = Object.fromEntries(Object.entries(valores).filter(([k]) => parametrosRanque.ehRanque(cat[k])));
		const desktop = Object.fromEntries(Object.entries(valores).filter(([k]) => !parametrosWeb.ehWeb(cat[k]) && !parametrosRanque.ehRanque(cat[k])));
		if (Object.keys(ranque).length) {
			if (!(await parametrosRanque.existe())) Object.keys(ranque).forEach((k) => problemas.push(`${cat[k].rotulo}: este parâmetro não existe nesta base`));
			else problemas.push(...(await parametrosRanque.problemas(cat, ranque)));
		}
		const existentes = await parametrosCliente.colunasExistentes('parametros', Object.keys(desktop));
		Object.keys(desktop).filter((k) => !existentes.includes(k)).forEach((k) => problemas.push(`${cat[k].rotulo}: este parâmetro não existe nesta base`));
		if (Object.keys(web).length && !(await parametrosWeb.existe())) {
			Object.keys(web).forEach((k) => problemas.push(`${cat[k].rotulo}: este parâmetro ainda não existe nesta base (peça ao suporte para aplicar o script do banco)`));
		}
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
		if (!Object.keys(valores).length) return res.status(422).json({ message: 'Nada a gravar.' });
		// Cadastros (serviço, cliente): o código precisa existir; o que não mudou passa
		if (Object.keys(valores).some((k) => cat[k].tipo === 'cadastro')) {
			const errosCadastro = await parametrosCadastro.conferir(cat, valores, null, await parametrosCliente.sistema());
			if (errosCadastro.length) return res.status(422).json({ message: errosCadastro.join('; '), erros: errosCadastro });
		}
		const ler = async () => ({ ...(await parametrosCliente.sistema()), ...(await parametrosWeb.ler(cat)), ...(await parametrosRanque.ler(cat)) });
		const antes = await ler();
		if (Object.keys(desktop).length) {
			await principal.query(`UPDATE parametros SET ${Object.keys(desktop).map((k) => `${k} = :${k}`).join(', ')}`, { replacements: desktop });
		}
		if (Object.keys(web).length) await parametrosWeb.gravar(web, req.userId);
		if (Object.keys(ranque).length) await parametrosRanque.gravar(cat, ranque);
		const depois = await ler();
		await auditoria.registrar(req, {
			tabela: 'parametros', entidade: 'Parâmetros do sistema', registroId: 1, acao: 'A', descricao: 'Parâmetros do sistema',
			antes: paraLog(cat, antes), depois: paraLog(cat, depois), rotulos: rotulos(cat),
		});
		res.json({ ok: true });
	} catch (erro) {
		console.error('Gravar parâmetros do sistema:', erro);
		res.status(500).json({ message: 'Não foi possível gravar os parâmetros do sistema agora.' });
	}
};

module.exports.gravarEmpresa = async function (req, res) {
	try {
		if (!(await permitido(req, res, PERMISSOES.empresa))) return;
		const filial = filialDe(req.params.filial);
		if (!(await require('../../services/parametro/empresa').liberada(req, filial))) return res.status(404).json({ message: 'Empresa não encontrada ou não liberada para você.' });
		const cat = todos('empresa');
		const colunas = await parametrosCliente.colunasExistentes('empresas', Object.keys(cat));
		const ler = async () => {
			const linha = (await consultar(`SELECT FILIAL filial, TRIM(NOME_FANTASIA) nome${colunas.length ? ', ' + colunas.join(', ') : ''} FROM empresas WHERE FILIAL = :filial`, { filial }))[0];
			return linha ? { ...linha, ...(await valoresWeb(cat, [filial]))(filial) } : linha;
		};
		const antes = await ler();
		if (!antes) return res.status(404).json({ message: 'Empresa não encontrada.' });
		const { valores, problemas } = validar(cat, req.body || {});
		// Os do desktop vão para principal.empresas; os só da web, para empresa_parametros
		const web = Object.fromEntries(Object.entries(valores).filter(([k]) => ehWeb(cat[k])));
		const listasStatus = Object.fromEntries(Object.entries(valores).filter(([k]) => ehStatusLista(cat[k])));
		// Os do CRM vão para crm_parametros (uma linha por empresa)
		const crm = Object.fromEntries(Object.entries(valores).filter(([k]) => crmParametros.ehCrm(cat[k])));
		// Os do Pedagógico vão para pedagogico.parametro (uma linha por empresa)
		const pedagogico = Object.fromEntries(Object.entries(valores).filter(([k]) => pedagogicoParametros.ehPedagogico(cat[k])));
		// Os da NF-e e do CT-e vão para param_nfe e param_cte (uma linha por empresa)
		const documento = Object.fromEntries(Object.entries(valores).filter(([k]) => documentoParametros.ehDocumento(cat[k])));
		const desktop = Object.fromEntries(Object.entries(valores).filter(([k]) => !documentoParametros.ehDocumento(cat[k]) && !ehWeb(cat[k]) && !ehStatusLista(cat[k]) && !crmParametros.ehCrm(cat[k]) && !perfilNegocio.ehPerfil(cat[k]) && !pedagogicoParametros.ehPedagogico(cat[k])));
		const colunasWeb = await parametrosCliente.colunasExistentes('empresa_parametros', Object.keys(web));
		Object.keys(desktop).filter((c) => !colunas.includes(c)).forEach((c) => problemas.push(`${cat[c].rotulo}: este parâmetro não existe nesta base`));
		Object.keys(web).filter((c) => !colunasWeb.includes(c)).forEach((c) => problemas.push(`${cat[c].rotulo}: este parâmetro ainda não existe nesta base (peça ao suporte para aplicar o script do banco)`));
		// Transação (tipo 'transacao'): de saída para cliente, ativa e de venda/outras saídas/transferência desta empresa
		for (const [chave, v] of Object.entries(valores)) {
			if (cat[chave].tipo !== 'transacao' || !v) continue;
			const erros = cat[chave].transacao === 'nota_debito'
				? await notaDebitoParametros.conferirTransacao(v, filial)
				: await transacaoVenda.validar({ codigo: v, filial, conferirVendedor: false });
			erros.forEach((e) => problemas.push(`${cat[chave].rotulo}: ${e}`));
		}
		// Status (tipo 'status'): precisa existir no cadastro de Status
		for (const [chave, v] of Object.entries(valores)) {
			if (cat[chave].tipo !== 'status' || !v || Number(v) === Number(antes[chave])) continue;
			const [st] = await consultar(`SELECT CODIGO FROM ${bancoPublico()}.cad_status WHERE CODIGO = :v`, { v }).catch(() => []);
			if (!st) problemas.push(`${cat[chave].rotulo}: status ${v} não encontrado`);
		}
		// Série (tipo 'serie'): de NF-e (modelo 55) desta empresa
		for (const [chave, v] of Object.entries(valores)) {
			if (cat[chave].tipo !== 'serie' || !v) continue;
			(await notaDebitoParametros.conferirSerie(v, filial)).forEach((e) => problemas.push(`${cat[chave].rotulo}: ${e}`));
		}
		// Tipo de recebimento do PIX do PDV (tipo 'tipo_recebimento'): com a integração do PIX nesta empresa
		for (const [chave, v] of Object.entries(valores)) {
			if (cat[chave].tipo !== 'tipo_recebimento' || !v) continue;
			if (!(await tiposRecebimentoPix(filial)).some((x) => x.codigo === Number(v))) {
				problemas.push(`${cat[chave].rotulo}: o tipo de recebimento ${v} não tem o PIX do Sicredi nem um convênio ativo do Sicoob, Inter ou Itaú nesta empresa`);
			}
		}
		// Cadastro escolhido numa lista (tipo 'cadastro', ex.: fornecedor da Receita do DARF da CBS)
		(await parametrosCadastro.conferir(cat, valores, filial, antes)).forEach((e) => problemas.push(e));
		// Modelo de etiqueta (tipo 'etiqueta_modelo'): da origem (e unidade) do parâmetro, ativo, de todas as empresas ou desta
		for (const [chave, v] of Object.entries(valores)) {
			if (cat[chave].tipo !== 'etiqueta_modelo' || !v) continue;
			const { origem, unidade } = etiquetaDe(cat[chave]);
			const m = await require('../../services/etiquetas/modelos').ler(v);
			if (!m) problemas.push(`${cat[chave].rotulo}: modelo ${v} não encontrado`);
			else if (m.origem !== origem) problemas.push(`${cat[chave].rotulo}: o modelo "${m.nome}" não é ${origem === 'PEDIDO' ? 'de pedido' : 'de faturamento'}`);
			else if (unidade && m.unidade !== unidade) problemas.push(`${cat[chave].rotulo}: o modelo "${m.nome}" não é por volume`);
			else if (m.ativo !== 'S') problemas.push(`${cat[chave].rotulo}: o modelo "${m.nome}" está inativo`);
			else if (m.filial && Number(m.filial) !== Number(filial)) problemas.push(`${cat[chave].rotulo}: o modelo "${m.nome}" é de outra empresa`);
		}
		// Contas do plano contábil (formato 'contas_contabeis'): precisam existir no plano
		for (const [chave, v] of Object.entries(valores)) {
			if (cat[chave].formato !== 'contas_contabeis' || !v) continue;
			const codigos = String(v).split(', ').map(Number);
			const existentes = new Set((await consultar('SELECT CODIGO c FROM plano_contabil WHERE CODIGO IN (:codigos)', { codigos })).map((l) => Number(l.c)));
			const faltam = codigos.filter((c) => !existentes.has(c));
			if (faltam.length) problemas.push(`${cat[chave].rotulo}: ${faltam.length > 1 ? 'as contas' : 'a conta'} ${faltam.join(', ')} não ${faltam.length > 1 ? 'existem' : 'existe'} no plano contábil`);
		}
		// Listas de status (separação no celular, conferência no SAX Separação): a tabela precisa existir e os
		// status, no cadastro de status
		for (const [k, v] of Object.entries(listasStatus)) {
			if (!(await statusEmpresa.existe(cat[k].tabela))) {
				problemas.push(`${cat[k].rotulo}: este parâmetro ainda não existe nesta base (peça ao suporte para aplicar o script do banco)`);
				continue;
			}
			const erro = statusEmpresa.mensagemInexistentes(await statusEmpresa.inexistentes(listaCodigos(v)));
			if (erro) problemas.push(`${cat[k].rotulo}: ${erro}`);
		}
		if (Object.keys(crm).length) {
			if (!(await crmParametros.existe())) Object.keys(crm).forEach((k) => problemas.push(`${cat[k].rotulo}: este parâmetro não existe nesta base (CRM não instalado)`));
			else problemas.push(...(await crmParametros.problemas(cat, crm, filial, antes)));
		}
		if (Object.keys(pedagogico).length) {
			if (!(await pedagogicoParametros.existe())) Object.keys(pedagogico).forEach((k) => problemas.push(`${cat[k].rotulo}: este parâmetro não existe nesta base (Pedagógico não instalado)`));
			else problemas.push(...(await pedagogicoParametros.problemas(cat, pedagogico, antes)));
		}
		problemas.push(...(await documentoParametros.problemas(cat, documento)));
		problemas.push(...(await perfilNegocio.problemas(cat, valores)));
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
		if (!Object.keys(valores).length) return res.status(422).json({ message: 'Nada a gravar.' });
		await crmParametros.gravar(cat, crm, filial);
		await pedagogicoParametros.gravar(cat, pedagogico, filial);
		await documentoParametros.gravar(cat, documento, filial);
		// Tipo de sistema: grava o perfil de negócio e ajusta a coluna do desktop (empresas.SISTEMA)
		await perfilNegocio.gravar(cat, valores, filial);
		// Troca a lista da empresa (o mesmo que o POST /empresa_parametros faz com status_separacao/status_conferencia)
		for (const [k, v] of Object.entries(listasStatus)) await statusEmpresa.gravar(cat[k].tabela, filial, listaCodigos(v));
		if (Object.keys(desktop).length) {
			await principal.query(`UPDATE empresas SET ${Object.keys(desktop).map((k) => `${k} = :${k}`).join(', ')} WHERE FILIAL = :filial`, { replacements: { ...Object.fromEntries(Object.entries(desktop).map(([k, v]) => [k, cat[k].binario ? paraBinario(v) : v])), filial } });
		}
		if (Object.keys(web).length) {
			const nomes = Object.keys(web);
			await principal.query(`INSERT INTO empresa_parametros (empresa_id, ${nomes.join(', ')}) VALUES (:filial, ${nomes.map((k) => `:${k}`).join(', ')})
				ON DUPLICATE KEY UPDATE ${nomes.map((k) => `${k} = VALUES(${k})`).join(', ')}`, { replacements: { ...web, filial } });
		}
		await auditoria.registrar(req, {
			tabela: 'empresas', entidade: 'Empresa', registroId: filial, acao: 'A', descricao: `Parâmetros da empresa ${filial} - ${antes.nome || ''}`.trim(),
			antes: paraLog(cat, antes), depois: paraLog(cat, await ler()), rotulos: rotulos(cat),
		});
		res.json({ ok: true });
	} catch (erro) {
		console.error('Gravar parâmetros da empresa:', erro);
		res.status(500).json({ message: 'Não foi possível gravar os parâmetros da empresa agora.' });
	}
};

// Para os testes (sem banco)
module.exports._teste = { paraBinario, validar, legivel, normalizar, mascarar, semSegredos, paraLog, listaCodigos, listaCampos, comOpcoesDeEtiqueta, comOpcoesDeStatus, comOpcoesDeTipoRecebimento, valoresWeb };
