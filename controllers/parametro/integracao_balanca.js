const { QueryTypes } = require('sequelize');
const archiver = require('archiver');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const formatos = require('../../services/integracao/balanca_carga/formatos');
const dados = require('../../services/integracao/balanca_carga/dados');

/*
 * Integrações > Balanças: carga de produtos para balanças etiquetadoras (Filizola, Toledo, Urano, Ramuza), como o SAX
 * desktop (Empresas > Integrações > Balança, Produtos > Integrações > Balanças e "Sincronizar balanças" de Integrações
 * SAX). No desktop o arquivo é gravado na pasta pela própria estação; no SAX Web a API gera o arquivo e o SAX Balança
 * (modo balança do SAX Separação, instalado no computador da balança) busca a carga e grava na pasta. A tela também
 * oferece o arquivo para baixar. Tabelas e regras: services/integracao/balanca_carga.
 *
 *   GET  /empresa/:id/integracao_balanca          balanças da empresa e "Integração ativa"                 1014.01 / 315.01
 *   PUT  /empresa/:id/integracao_balanca          grava { ativo, balancas: [{ id, modelo, caminho, ativa }] } 1014.03 / 315.03
 *   GET  /balanca_carga/ativa                     alguma empresa liberada tem a integração ligada (Mais ações do produto)
 *   GET  /balanca_carga/modelos                   modelos aceitos (código gravado pelo desktop)
 *   GET  /balanca_carga/produto/:id               balanças do produto por empresa                         009.01
 *   PUT  /balanca_carga/produto/:id               grava { empresa_id, tabela_preco_id, balancas: [ids] }  009.03
 *   GET  /balanca_carga                           balanças ativas com a versão da carga                    433.91 / 1014.01 / 315.01
 *   GET  /balanca_carga/:id                       carga (arquivos em base64, produtos de fora e motivo)     433.91 / 1014.01 / 315.01
 *   GET  /balanca_carga/:id/arquivo               carga em .zip para baixar                                433.91
 *   POST /balanca_carga/:id/gravada               a estação conta que gravou (ou não) a carga na pasta      433.91
 */

const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';

const PERMISSOES = {
	consultar: ['1014.01', '315.01'],
	alterar: ['1014.03', '315.03'],
	produto: ['009.01'],
	produtoAlterar: ['009.03'],
	carga: ['433.91', '1014.01', '315.01'],
	baixar: ['433.91'],
};
const BASE = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const FUNCOES = {
	consultar: `${BASE} &gt; Supervisor &gt; 1014 - Parâmetros das integrações &gt; Marcar Consultar (1014.01)`,
	alterar: `${BASE} &gt; Supervisor &gt; 1014 - Parâmetros das integrações &gt; Marcar Alterar (1014.03)`,
	produto: `${BASE} &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro &gt; Marcar Consultar (009.01)`,
	produtoAlterar: `${BASE} &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro &gt; Marcar Alterar (009.03)`,
	carga: `${BASE} &gt; Configurações &gt; 433 - Integrações MaestriaTech &gt; Marcar Integrar Produtos Balança (433.91)`,
	baixar: `${BASE} &gt; Configurações &gt; 433 - Integrações MaestriaTech &gt; Marcar Integrar Produtos Balança (433.91)`,
};

async function temPermissao(req, tipo) {
	for (const codigo of PERMISSOES[tipo]) if (await helper.verificarPermissao(codigo, req.userId)) return true;
	return false;
}
function semPermissao(res, acao, tipo) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${FUNCOES[tipo]}</small>`,
		permissao: PERMISSOES[tipo][0],
	});
}
async function empresaLiberada(id, req) {
	if (!/^\d+$/.test(String(id))) return null;
	if (!(await filiais.liberada(req, Number(id)))) return null;
	return Empresa.findOne({ where: { codigo: Number(id) } });
}
const nomeEmpresa = (e) => (e && (e.nome_fantasia || e.razao_social)) || '';
const erro500 = (res, onde, e, msg) => { console.error(`Erro em integracao_balanca.${onde}:`, e); return res.status(500).json({ message: msg }); };

/* ---------- Configuração por empresa ---------- */

const LOG_EMPRESA = {
	tabela: 'balancas', entidade: 'Integração Balança',
	rotulos: { ativo: 'Integração ativa', balancas: 'Balanças' },
};
const textoBalancas = (lista) => lista.map((b) => `${b.modelo_nome}${b.caminho ? ` (${b.caminho})` : ''}${b.ativa === 'N' ? ' - inativa' : ''}`).join('; ');
const paraLogEmpresa = (t) => ({ ativo: t.ativo, balancas: textoBalancas(t.balancas) });

async function configuracao(empresaId, transaction) {
	const balancas = await dados.balancasDaEmpresa(empresaId, transaction);
	return { empresa_id: Number(empresaId), ativo: balancas.some((b) => b.integracao_ativa === 'S') ? 'S' : 'N', balancas, modelos: formatos.MODELOS };
}

module.exports.obter = async function (req, res) {
	try {
		if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração com as balanças', 'consultar');
		if (!await empresaLiberada(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
		res.json(await configuracao(req.params.id));
	} catch (e) { return erro500(res, 'obter', e, 'Erro ao consultar a integração com as balanças.'); }
};

module.exports.salvar = async function (req, res) {
	if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração com as balanças', 'alterar');
	const empresaId = Number(req.params.id);
	try {
		if (!await empresaLiberada(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
		const b = req.body || {};
		const ativo = texto(b.ativo) === 'S' ? 'S' : 'N';
		const lista = Array.isArray(b.balancas) ? b.balancas : [];
		const antes = await configuracao(empresaId);
		const problemas = [];
		const modelosVistos = new Set();
		const novas = lista.map((x, i) => {
			const modelo = texto(x.modelo);
			const caminho = texto(x.caminho);
			const linha = `Balança ${i + 1}`;
			if (!formatos.MODELOS.some((m) => m.codigo === modelo)) problemas.push(`${linha}: escolha o modelo`);
			else if (modelosVistos.has(modelo)) problemas.push(`${linha}: o modelo ${formatos.nomeModelo(modelo)} já está na lista (um por empresa)`);
			modelosVistos.add(modelo);
			if (caminho.length > 255) problemas.push(`${linha}: a pasta aceita no máximo 255 caracteres`);
			const id = Number(x.id) || 0;
			if (id && !antes.balancas.some((a) => a.id === id)) problemas.push(`${linha}: balança não encontrada nesta empresa`);
			return { id, modelo, caminho, ativa: texto(x.ativa) === 'N' ? 'N' : 'S' };
		});
		if (ativo === 'S' && !novas.some((n) => n.ativa === 'S')) problemas.push('Para ligar a integração, cadastre ao menos uma balança ativa');
		if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

		// Balança retirada da lista com produtos vinculados: não exclui (inative), como os demais cadastros
		const retiradas = antes.balancas.filter((a) => !novas.some((n) => n.id === a.id));
		const emUso = retiradas.filter((r) => r.produtos > 0);
		if (emUso.length) {
			return res.status(409).json({
				message: `Não é possível excluir: ${emUso.map((r) => `${r.modelo_nome} tem ${r.produtos} produto(s) vinculado(s)`).join('; ')}. Retire os produtos da balança (Produtos > Mais ações > Balanças) ou marque a balança como inativa.`,
				vinculos: emUso.map((r) => ({ id: r.id, modelo: r.modelo_nome, produtos: r.produtos })),
			});
		}

		await db_principal.transaction(async (transaction) => {
			const q = (sql, replacements) => db_principal.query(sql, { replacements, transaction });
			for (const r of retiradas) {
				await q(`DELETE FROM ${P()}_principal.integracao_balanca WHERE BALANCA_ID = :id AND FILIAL = :empresa`, { id: r.id, empresa: empresaId });
				await q(`DELETE FROM ${P()}_principal.balancas WHERE ID = :id AND FILIAL = :empresa`, { id: r.id, empresa: empresaId });
			}
			for (const n of novas) {
				const repl = { empresa: empresaId, modelo: n.modelo, caminho: n.caminho || null, ativa: n.ativa, integracao: ativo, id: n.id };
				if (n.id) {
					await q(`UPDATE ${P()}_principal.balancas SET MODELO_BALANCA = :modelo, CAMINHO_TXT = :caminho, BALANCA_ATIVA = :ativa, INTEGRACAO_ATIVA = :integracao
						WHERE ID = :id AND FILIAL = :empresa`, repl);
				} else {
					await q(`INSERT INTO ${P()}_principal.balancas (INTEGRACAO_ATIVA, FILIAL, MODELO_BALANCA, CAMINHO_TXT, BALANCA_ATIVA)
						VALUES (:integracao, :empresa, :modelo, :caminho, :ativa)`, repl);
				}
			}
			await q(`UPDATE ${P()}_principal.balancas SET INTEGRACAO_ATIVA = :integracao WHERE FILIAL = :empresa`, { integracao: ativo, empresa: empresaId });
		});

		const depois = await configuracao(empresaId);
		const acao = antes.balancas.length ? 'A' : 'I';
		await auditoria.registrar(req, { ...LOG_EMPRESA, registroId: empresaId, acao, descricao: `empresa ${empresaId}`, antes: acao === 'A' ? paraLogEmpresa(antes) : null, depois: paraLogEmpresa(depois) });
		if (ativo === 'S') {
			await require('./integracoes').registrarAtivacao(req, empresaId, 'balanca').catch((e) => console.error('Balança: falha ao registrar a ativação na loja:', e.message));
		}
		res.json({ message: 'Integração com as balanças salva.', data: depois });
	} catch (e) { return erro500(res, 'salvar', e, 'Erro ao salvar a integração com as balanças.'); }
};

/* ---------- Ativa (campos do produto só aparecem com a integração ligada) ---------- */

module.exports.ativa = async function (req, res) {
	try {
		const lista = await filiais.permitidas(req);
		res.json({ ativa: (await dados.empresasAtivas(lista)).length > 0 });
	} catch (e) { return erro500(res, 'ativa', e, 'Erro ao consultar a integração com as balanças.'); }
};

module.exports.modelos = async function (req, res) {
	res.json({ data: formatos.MODELOS });
};

/* ---------- Balanças do produto ---------- */

const LOG_PRODUTO = {
	tabela: 'integracao_balanca', entidade: 'Balanças do produto',
	rotulos: { empresa: 'Empresa', tabela_preco: 'Tabela de preço', balancas: 'Balanças' },
};

async function tabelasPreco(ids) {
	if (!ids.length) return {};
	const linhas = await db_principal.query(`SELECT CODIGO, DESCRICAO, ATIVO FROM ${P()}_publico.tab_precos WHERE CODIGO IN (${ids.map(Number).join(',')})`, { type: QueryTypes.SELECT });
	return Object.fromEntries(linhas.map((l) => [Number(l.CODIGO), { nome: l.DESCRICAO, ativa: l.ATIVO !== 'N' }]));
}

async function produtoExiste(id) {
	if (!/^\d+$/.test(String(id))) return null;
	const [l] = await db_principal.query(`SELECT CODIGO, DESCRICAO FROM ${P()}_publico.cad_prod WHERE CODIGO = :id`, { type: QueryTypes.SELECT, replacements: { id: Number(id) } });
	return l || null;
}

async function balancasDoProduto(req, produtoId) {
	const lista = await filiais.permitidas(req);
	const empresas = await dados.empresasAtivas(lista);
	const vinculos = await dados.vinculosDoProduto(produtoId);
	const tabelas = await tabelasPreco([...new Set(vinculos.map((v) => v.tabela_preco_id).filter(Boolean))]);
	const saida = [];
	for (const empresaId of empresas.sort((a, b) => a - b)) {
		const empresa = await Empresa.findOne({ where: { codigo: empresaId } });
		const doProduto = vinculos.filter((v) => v.empresa_id === empresaId);
		const tabela = (doProduto.find((v) => v.tabela_preco_id) || {}).tabela_preco_id || 0;
		const balancas = (await dados.balancasDaEmpresa(empresaId)).filter((b) => b.ativa === 'S' && b.integracao_ativa === 'S');
		saida.push({
			empresa_id: empresaId, empresa_nome: nomeEmpresa(empresa),
			tabela_preco_id: tabela, tabela_preco_nome: (tabelas[tabela] || {}).nome || '',
			balancas: balancas.map((b) => ({ id: b.id, modelo: b.modelo, modelo_nome: b.modelo_nome, caminho: b.caminho, marcada: doProduto.some((v) => v.balanca_id === b.id) })),
		});
	}
	return saida;
}

const paraLogProduto = (empresa) => (empresa ? {
	empresa: `${empresa.empresa_id} - ${empresa.empresa_nome}`,
	tabela_preco: empresa.tabela_preco_id ? `${empresa.tabela_preco_id} - ${empresa.tabela_preco_nome}` : '',
	balancas: empresa.balancas.filter((b) => b.marcada).map((b) => b.modelo_nome).join(', '),
} : null);

module.exports.produto = async function (req, res) {
	try {
		if (!await temPermissao(req, 'produto')) return semPermissao(res, 'consultar o cadastro de produtos', 'produto');
		const prod = await produtoExiste(req.params.id);
		if (!prod) return res.status(404).json({ message: 'Produto não encontrado.' });
		res.json({ produto: { codigo: Number(prod.CODIGO), descricao: prod.DESCRICAO }, empresas: await balancasDoProduto(req, prod.CODIGO) });
	} catch (e) { return erro500(res, 'produto', e, 'Erro ao consultar as balanças do produto.'); }
};

module.exports.salvarProduto = async function (req, res) {
	if (!await temPermissao(req, 'produtoAlterar')) return semPermissao(res, 'alterar o cadastro de produtos', 'produtoAlterar');
	try {
		const prod = await produtoExiste(req.params.id);
		if (!prod) return res.status(404).json({ message: 'Produto não encontrado.' });
		const produtoId = Number(prod.CODIGO);
		const b = req.body || {};
		const empresaId = Number(b.empresa_id) || 0;
		const antesTodas = await balancasDoProduto(req, produtoId);
		const antes = antesTodas.find((e) => e.empresa_id === empresaId);
		if (!antes) return res.status(404).json({ message: 'Empresa sem a integração com balanças ligada, ou não liberada para você.' });
		const marcadas = [...new Set((Array.isArray(b.balancas) ? b.balancas : []).map(Number).filter(Boolean))];
		const tabelaId = Number(b.tabela_preco_id) || 0;
		const problemas = [];
		const invalidas = marcadas.filter((id) => !antes.balancas.some((x) => x.id === id));
		if (invalidas.length) problemas.push('Há balança que não está ativa nesta empresa');
		if (marcadas.length) {
			if (!tabelaId) problemas.push('Informe a tabela de preço (o preço enviado à balança sai dela)');
			else {
				const t = (await tabelasPreco([tabelaId]))[tabelaId];
				if (!t) problemas.push(`Tabela de preço ${tabelaId} não encontrada`);
				else if (!t.ativa) problemas.push(`A tabela de preço ${tabelaId} - ${t.nome} está inativa`);
			}
		}
		if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

		await db_principal.transaction(async (transaction) => {
			const q = (sql, replacements) => db_principal.query(sql, { replacements, transaction });
			await q(`DELETE FROM ${P()}_principal.integracao_balanca WHERE FILIAL = :empresa AND PRODUTO_ID = :produto`, { empresa: empresaId, produto: produtoId });
			for (const balancaId of marcadas) {
				await q(`INSERT INTO ${P()}_principal.integracao_balanca (FILIAL, PRODUTO_ID, BALANCA_ID, TABELA_PRECO_ID, INTEGRACAO_ATIVA)
					VALUES (:empresa, :produto, :balanca, :tabela, 'S')`, { empresa: empresaId, produto: produtoId, balanca: balancaId, tabela: tabelaId });
			}
		});
		// Pendência da integração, como o desktop: o "Sincronizar balanças" do desktop continua vendo a alteração
		if (marcadas.length) {
			await db_principal.query(`INSERT INTO ${P()}_principal.pendencias_integracao
				(ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
				VALUES (:produto, 'BALANCA', 'BALANCA', NOW(), :empresa, 21, '', 0, '') ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`,
			{ replacements: { produto: produtoId, empresa: empresaId } }).catch((e) => console.error('Balança: pendência não gravada:', e.message));
		}
		const depois = (await balancasDoProduto(req, produtoId)).find((e) => e.empresa_id === empresaId);
		await auditoria.registrar(req, { ...LOG_PRODUTO, tabela: 'cad_prod', registroId: produtoId, acao: 'A', descricao: texto(prod.DESCRICAO), antes: paraLogProduto(antes), depois: paraLogProduto(depois) });
		res.json({ message: marcadas.length ? 'Balanças do produto salvas.' : 'O produto saiu das balanças desta empresa.', data: depois });
	} catch (e) { return erro500(res, 'salvarProduto', e, 'Erro ao salvar as balanças do produto.'); }
};

/* ---------- Carga ---------- */

async function balancaLiberada(req, id) {
	if (!/^\d+$/.test(String(id))) return null;
	const b = await dados.balanca(id);
	if (!b || !(await filiais.liberada(req, b.empresa_id))) return null;
	return b;
}

const resumoCarga = (c) => ({ ...c.balanca, versao: c.versao, total: c.total, fora: c.fora.length, arquivos: c.arquivos.map((a) => a.nome) });

module.exports.listar = async function (req, res) {
	try {
		if (!await temPermissao(req, 'carga')) return semPermissao(res, 'consultar a carga das balanças', 'carga');
		const lista = await filiais.permitidas(req);
		const empresa = Number(req.query.empresa) || 0;
		let empresas = await dados.empresasAtivas(lista);
		if (empresa) empresas = empresas.filter((e) => e === empresa);
		const saida = [];
		for (const e of empresas) {
			const controle = await db_principal.query(`SELECT ID, CARGA_VERSAO, CARGA_DATA, CARGA_ESTACAO, CARGA_MENSAGEM FROM ${P()}_principal.balancas WHERE FILIAL = :e`,
				{ type: QueryTypes.SELECT, replacements: { e } }).catch(() => []);
			for (const b of (await dados.balancasDaEmpresa(e)).filter((x) => x.ativa === 'S')) {
				const c = await dados.carga(b);
				const k = controle.find((x) => Number(x.ID) === b.id) || {};
				saida.push({
					...resumoCarga(c),
					gravada: { versao: k.CARGA_VERSAO || '', data: k.CARGA_DATA || null, estacao: k.CARGA_ESTACAO || '', mensagem: k.CARGA_MENSAGEM || '' },
				});
			}
		}
		res.json({ data: saida });
	} catch (e) { return erro500(res, 'listar', e, 'Erro ao consultar a carga das balanças.'); }
};

module.exports.carga = async function (req, res) {
	try {
		if (!await temPermissao(req, 'carga')) return semPermissao(res, 'consultar a carga das balanças', 'carga');
		const b = await balancaLiberada(req, req.params.id);
		if (!b) return res.status(404).json({ message: 'Balança não encontrada ou de empresa não liberada para você.' });
		const c = await dados.carga(b);
		const comProdutos = String(req.query.produtos || '') === '1';
		res.json({
			...resumoCarga(c), fora: c.fora,
			...(comProdutos ? { produtos: c.produtos } : {}),
			arquivos: c.arquivos.map((a) => ({ nome: a.nome, codificacao: 'latin1', conteudo: a.conteudo.toString('base64') })),
		});
	} catch (e) { return erro500(res, 'carga', e, 'Erro ao gerar a carga da balança.'); }
};

module.exports.arquivo = async function (req, res) {
	try {
		if (!await temPermissao(req, 'baixar')) return semPermissao(res, 'baixar a carga das balanças', 'baixar');
		const b = await balancaLiberada(req, req.params.id);
		if (!b) return res.status(404).json({ message: 'Balança não encontrada ou de empresa não liberada para você.' });
		const c = await dados.carga(b);
		if (!c.arquivos.length) return res.status(422).json({ message: 'A balança não tem produtos para enviar (vincule produtos em Produtos > Mais ações > Balanças).', fora: c.fora });
		const nome = `carga_${b.modelo_nome.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/_+$/, '')}_empresa${b.empresa_id}.zip`;
		res.setHeader('Content-Type', 'application/zip');
		res.setHeader('Content-Disposition', `attachment; filename="${nome}"`);
		const zip = archiver('zip', { zlib: { level: 9 } });
		zip.on('error', (e) => { console.error('Balança: erro ao montar o zip:', e); res.destroy(e); });
		zip.pipe(res);
		for (const a of c.arquivos) zip.append(a.conteudo, { name: a.nome });
		await zip.finalize();
	} catch (e) { return erro500(res, 'arquivo', e, 'Erro ao gerar o arquivo da balança.'); }
};

module.exports.gravada = async function (req, res) {
	try {
		if (!await temPermissao(req, 'baixar')) return semPermissao(res, 'registrar a carga das balanças', 'baixar');
		const b = await balancaLiberada(req, req.params.id);
		if (!b) return res.status(404).json({ message: 'Balança não encontrada ou de empresa não liberada para você.' });
		const corpo = req.body || {};
		const versao = texto(corpo.versao).slice(0, 16);
		const estacao = texto(corpo.estacao || req.headers['x-estacao']).slice(0, 60);
		const erro = texto(corpo.erro).slice(0, 255);
		await db_principal.query(`UPDATE ${P()}_principal.balancas SET CARGA_VERSAO = :versao, CARGA_DATA = NOW(), CARGA_ESTACAO = :estacao, CARGA_MENSAGEM = :mensagem WHERE ID = :id`,
			{ replacements: { versao: erro ? '' : versao, estacao, mensagem: erro || `Carga gravada em ${texto(corpo.pasta).slice(0, 180) || 'pasta da balança'}`, id: b.id } });
		res.json({ message: 'Registrado.' });
	} catch (e) { return erro500(res, 'gravada', e, 'Erro ao registrar a carga da balança.'); }
};
