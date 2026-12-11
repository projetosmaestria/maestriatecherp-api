const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const { ErroFiltro } = require('../../utils/filtro_avancado');

/*
 * "Copiar TODOS fornecedores para o cadastro do Cliente" do menu de contexto da consulta de fornecedores do SAX desktop
 * (u_consultafornecedor.pas, popCopiarTodosFornecedoresParaClientesClick; cópia campo a campo de
 * uMapeamentoDados.pas, TMapeamentoClienteFornecedor.copiarFornecedorParaCliente). Permissão 002.19.
 *
 *   POST /fornecedor/copiar-clientes/previa   { codigos: [..] } ou { filtros: {texto, ativo, ativ_empr, estado, avancado} }
 *   POST /fornecedor/copiar-clientes          o mesmo corpo; acima de LIMITE_IMEDIATO ações roda em segundo plano (sino)
 *
 * No SAX Web vale para os fornecedores selecionados na grid ou, sem seleção, para os filtrados. Para cada um:
 *   - ligar: já existe cliente ativo com o mesmo CPF/CNPJ (só dígitos) e sem fornecedor ligado → grava
 *     cad_clie.FORNECEDOR_COPIA_ID e cad_forn.CLIENTE_COPIA_ID, como a 1ª etapa do desktop;
 *   - criar: não há cliente com o documento → cadastra o cliente com os dados do fornecedor (2ª etapa do desktop);
 *   - ignorar, com o motivo: inativo, sem CPF/CNPJ, já ligado a um cliente, documento repetido entre os fornecedores,
 *     ou cliente com o documento inativo ou ligado a outro fornecedor.
 * Diferenças do desktop: ligação existente nunca é sobrescrita (o desktop trocava), o documento é comparado só pelos
 * dígitos (o desktop comparava com a máscara) e cada cliente criado ou ligado entra no log de alterações.
 */

const PERMISSAO = '002.19';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 002 - Fornecedores &gt; Marcar Criar Cliente Cópia do Fornecedor (002.19)';
const LIMITE_IMEDIATO = 300;

const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const digitos = (v) => String(v || '').replace(/\D/g, '');
const DOC_SQL = (col) => `REPLACE(REPLACE(REPLACE(REPLACE(${col}, '.', ''), '/', ''), '-', ''), ' ', '')`;
const nomeDe = (f) => String((f.nome_fantasia && /[\p{L}\p{N}]/u.test(f.nome_fantasia) ? f.nome_fantasia : f.razao_social) || '').trim();

const MOTIVOS = {
	inativo: 'Fornecedor inativo',
	sem_documento: 'Sem CPF/CNPJ válido',
	ja_ligado: 'Já tem cliente ligado',
	repetido: 'CPF/CNPJ repetido em outro fornecedor da seleção',
	cliente_inativo: 'Cliente com o mesmo CPF/CNPJ está inativo',
	cliente_de_outro: 'Cliente com o mesmo CPF/CNPJ já ligado a outro fornecedor',
};

// Campos do cliente e de onde vêm no fornecedor (uMapeamentoDados.pas, TMapeamentoClienteFornecedor.Create)
const MAPA = [
	['NOME', 'RAZAO_SOCIAL'], ['APELIDO', 'NOME_FANTASIA'], ['ATIVO', 'ATIVO'], ['BAIRRO', 'BAIRRO'], ['BANCO7', 'BANCO'],
	['CELULAR', 'CELULAR'], ['CEP', 'CEP'], ['CIDADE', 'CIDADE'], ['CPF', 'CNPJ'], ['COD_CIDADE_IBGE', 'COD_CIDADE_IBGE'],
	['COMPLEMENTO', 'COMPLEMENTO'], ['CONTA7', 'CONTA'], ['CONTRIB', 'CONTRIB'], ['EMAIL', 'EMAIL'], ['ENDERECO', 'ENDERECO'],
	['ESTADO', 'ESTADO'], ['FIS_JUR', 'FIS_JUR'], ['RG', 'INSCRICAO'], ['NUMERO', 'NUMERO'], ['OBSERVACOES', 'OBSERVACOES'],
	['PAIS', 'PAIS'], ['REGIME_TRIBUT', 'REGIME_TRIBUT'], ['TELEFONE_COM', 'TELEFONE'], ['TOLLFREE', 'TOLL_FREE'],
];
// Rótulos do log do cliente criado (os mesmos da tela de clientes)
const ROTULOS_CLIENTE = {
	nome: 'Razão social / nome', apelido: 'Nome fantasia / apelido', doc: 'CPF/CNPJ', rg: 'IE / RG', tipo: 'Tipo de pessoa', ativo: 'Situação',
	telefone: 'Telefone comercial', celular: 'Celular', email: 'E-mail', cep: 'CEP', endereco: 'Endereço', numero: 'Número', complemento: 'Complemento',
	bairro: 'Bairro', cidade: 'Cidade', estado: 'UF', fornecedor_copia_id: 'Fornecedor de origem',
};

function semPermissao(res) {
	return res.status(403).json({ message: `Você não tem permissão para criar clientes a partir de fornecedores.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>` });
}

/** Fornecedores do pedido: os selecionados (dentro dos que o usuário pode ver) ou os dos filtros da grid. */
async function codigosDoPedido(req) {
	const fornecedor = require('./fornecedor');
	const body = req.body || {};
	if (Array.isArray(body.codigos) && body.codigos.length) {
		const pedidos = new Set(body.codigos.map((c) => Number(helper.verificarDecodificarPk(c)) || 0).filter(Boolean));
		const visiveis = await fornecedor.codigosFiltrados(req, {});
		return visiveis.filter((c) => pedidos.has(c));
	}
	return fornecedor.codigosFiltrados(req, body.filtros || {});
}

/** Classifica cada fornecedor em ligar, criar ou ignorar (com o motivo). */
async function classificar(codigos, transaction) {
	if (!codigos.length) return { ligar: [], criar: [], ignorar: [] };
	const fornecedores = await consultar(`SELECT CODIGO codigo, TRIM(RAZAO_SOCIAL) razao_social, TRIM(NOME_FANTASIA) nome_fantasia, ATIVO ativo,
		TRIM(CNPJ) cnpj, ${DOC_SQL('CNPJ')} doc, COALESCE(CLIENTE_COPIA_ID, 0) cliente_copia_id
		FROM cad_forn WHERE CODIGO IN (:codigos) ORDER BY CODIGO`, { codigos }, transaction);
	const docs = [...new Set(fornecedores.map((f) => f.doc).filter(Boolean))];
	const clientes = await consultar(`SELECT CODIGO codigo, ${DOC_SQL('CPF')} doc, ATIVO ativo, COALESCE(FORNECEDOR_COPIA_ID, 0) fornecedor_copia_id
		FROM cad_clie WHERE ${docs.length ? `${DOC_SQL('CPF')} IN (:docs) OR ` : ''}FORNECEDOR_COPIA_ID IN (:codigos) ORDER BY CODIGO`, { docs, codigos }, transaction);
	const copiaDe = new Map();
	const porDoc = new Map();
	for (const c of clientes) {
		if (Number(c.fornecedor_copia_id) > 0 && !copiaDe.has(Number(c.fornecedor_copia_id))) copiaDe.set(Number(c.fornecedor_copia_id), c.codigo);
		if (c.doc) porDoc.set(c.doc, [...(porDoc.get(c.doc) || []), c]);
	}
	const existeCliente = new Set((await consultar('SELECT CODIGO codigo FROM cad_clie WHERE CODIGO IN (:ids)', { ids: [0, ...fornecedores.map((f) => Number(f.cliente_copia_id)).filter(Boolean)] }, transaction)).map((c) => Number(c.codigo)));

	const r = { ligar: [], criar: [], ignorar: [] };
	const vistos = new Map();
	const usadosNaLigacao = new Set();
	for (const f of fornecedores) {
		const item = { codigo: f.codigo, nome: nomeDe(f), documento: f.cnpj };
		const ignorar = (motivo, extra = '') => r.ignorar.push({ ...item, motivo, detalhe: extra });
		if (f.ativo === 'N') { ignorar('inativo'); continue; }
		if (!/^(\d{11}|\d{14})$/.test(f.doc) || /^(\d)\1+$/.test(f.doc)) { ignorar('sem_documento'); continue; }
		if (copiaDe.has(Number(f.codigo))) { ignorar('ja_ligado', `cliente ${copiaDe.get(Number(f.codigo))}`); continue; }
		if (Number(f.cliente_copia_id) > 0 && existeCliente.has(Number(f.cliente_copia_id))) { ignorar('ja_ligado', `cliente ${f.cliente_copia_id}`); continue; }
		if (vistos.has(f.doc)) { ignorar('repetido', `fornecedor ${vistos.get(f.doc)}`); continue; }
		vistos.set(f.doc, f.codigo);
		const mesmos = porDoc.get(f.doc) || [];
		const livre = mesmos.find((c) => c.ativo !== 'N' && !(Number(c.fornecedor_copia_id) > 0) && !usadosNaLigacao.has(c.codigo));
		if (livre) { usadosNaLigacao.add(livre.codigo); r.ligar.push({ ...item, cliente: livre.codigo }); continue; }
		if (mesmos.some((c) => Number(c.fornecedor_copia_id) > 0)) { ignorar('cliente_de_outro', `cliente ${mesmos.find((c) => Number(c.fornecedor_copia_id) > 0).codigo}`); continue; }
		if (mesmos.length) { ignorar('cliente_inativo', `cliente ${mesmos[0].codigo}`); continue; }
		r.criar.push(item);
	}
	return r;
}

function resumo(r, total) {
	const motivos = {};
	for (const i of r.ignorar) motivos[i.motivo] = (motivos[i.motivo] || 0) + 1;
	return {
		total,
		ligar: r.ligar.length,
		criar: r.criar.length,
		ignorar: r.ignorar.length,
		motivos: Object.entries(motivos).map(([motivo, quantidade]) => ({ motivo, texto: MOTIVOS[motivo], quantidade })).sort((a, b) => b.quantidade - a.quantidade),
		segundo_plano: r.ligar.length + r.criar.length > LIMITE_IMEDIATO,
		exemplos: {
			ligar: r.ligar.slice(0, 20),
			criar: r.criar.slice(0, 20),
			ignorar: r.ignorar.slice(0, 50).map((i) => ({ ...i, texto: MOTIVOS[i.motivo] })),
		},
	};
}

async function pedido(req, res) {
	if (!await helper.verificarPermissao(PERMISSAO, req.userId)) { semPermissao(res); return null; }
	try {
		return await codigosDoPedido(req);
	} catch (erro) {
		if (erro instanceof ErroFiltro) { res.status(422).json({ message: erro.message, erros: [erro.message] }); return null; }
		throw erro;
	}
}

/** POST /fornecedor/copiar-clientes/previa — quantos serão ligados, criados e ignorados (e por quê). */
module.exports.previa = async function (req, res) {
	try {
		const codigos = await pedido(req, res);
		if (!codigos) return;
		res.json(resumo(await classificar(codigos), codigos.length));
	} catch (erro) {
		console.error('Erro na prévia da cópia de fornecedores para clientes:', erro);
		res.status(500).json({ message: 'Erro ao conferir os fornecedores para a cópia.' });
	}
};

/** Liga o fornecedor ao cliente de mesmo documento, só onde a ligação está vazia. */
async function ligar(req, item, logs) {
	await publico.transaction(async (transaction) => {
		const [[c], [f]] = await Promise.all([
			consultar('SELECT COALESCE(FORNECEDOR_COPIA_ID, 0) v FROM cad_clie WHERE CODIGO = :c FOR UPDATE', { c: item.cliente }, transaction),
			consultar('SELECT COALESCE(CLIENTE_COPIA_ID, 0) v FROM cad_forn WHERE CODIGO = :f FOR UPDATE', { f: item.codigo }, transaction),
		]);
		if (!c || !f || Number(c.v) > 0) throw new Error('ligação alterada por outra pessoa');
		await publico.query('UPDATE cad_clie SET FORNECEDOR_COPIA_ID = :f WHERE CODIGO = :c', { replacements: { f: item.codigo, c: item.cliente }, transaction });
		if (!(Number(f.v) > 0)) await publico.query('UPDATE cad_forn SET CLIENTE_COPIA_ID = :c WHERE CODIGO = :f', { replacements: { f: item.codigo, c: item.cliente }, transaction });
		logs.push({ tabela: 'cad_clie', entidade: 'Cliente', registroId: item.cliente, acao: 'A', antes: { fornecedor_copia_id: '' }, depois: { fornecedor_copia_id: `${item.nome} (${item.codigo})` }, rotulos: { fornecedor_copia_id: 'Fornecedor de origem' }, descricao: item.nome });
		if (!(Number(f.v) > 0)) logs.push({ tabela: 'cad_forn', entidade: 'Fornecedor', registroId: item.codigo, acao: 'A', antes: { cliente_copia_id: '' }, depois: { cliente_copia_id: String(item.cliente) }, rotulos: { cliente_copia_id: 'Cliente cópia' }, descricao: item.nome });
	});
}

/** Cria o cliente com os dados do fornecedor, como o desktop (SUFRAMA vazio e crédito zero). */
async function criar(req, item, logs) {
	await publico.transaction(async (transaction) => {
		const [f] = await consultar(`SELECT ${MAPA.map(([, o]) => o).join(', ')} FROM cad_forn WHERE CODIGO = :f`, { f: item.codigo }, transaction);
		if (!f) throw new Error('fornecedor não encontrado');
		// Outro processo pode ter criado ou ligado um cliente entre a prévia e a gravação
		const [existe] = await consultar(`SELECT CODIGO FROM cad_clie WHERE FORNECEDOR_COPIA_ID = :f OR ${DOC_SQL('CPF')} = :doc LIMIT 1`, { f: item.codigo, doc: digitos(f.CNPJ) }, transaction);
		if (existe) throw new Error(`já existe o cliente ${existe.CODIGO}`);
		const valores = {};
		for (const [destino, origem] of MAPA) valores[destino] = f[origem] === null || f[origem] === undefined ? '' : f[origem];
		if (!['S', 'SE', 'N'].includes(valores.REGIME_TRIBUT)) valores.REGIME_TRIBUT = 'N';
		if (!['S', 'N'].includes(valores.CONTRIB)) valores.CONTRIB = 'N';
		if (!String(valores.PAIS || '').trim()) valores.PAIS = '1058';
		const colunas = [...MAPA.map(([d]) => d), 'SUFRAMA', 'CREDITO', 'FORNECEDOR_COPIA_ID', 'DATA_CADASTRO', 'OBS_BANCARIA', 'OBS_COMERCIAL1', 'OBS_COMERCIAL2', 'OBS_COMERCIAL3', 'OBS_PESSOAL'];
		const [id] = await publico.query(`INSERT INTO cad_clie (${colunas.join(', ')}) VALUES (${MAPA.map(([d]) => `:${d}`).join(', ')}, '', 0, :fornecedor, CURDATE(), ' ', ' ', ' ', ' ', ' ')`,
			{ replacements: { ...valores, fornecedor: item.codigo }, type: QueryTypes.INSERT, transaction });
		logs.push({
			tabela: 'cad_clie', entidade: 'Cliente', registroId: id, acao: 'I', rotulos: ROTULOS_CLIENTE, descricao: String(valores.APELIDO || valores.NOME).trim(),
			depois: {
				nome: valores.NOME, apelido: valores.APELIDO, doc: valores.CPF, rg: valores.RG, tipo: valores.FIS_JUR === 'F' ? 'Pessoa física' : 'Pessoa jurídica',
				ativo: valores.ATIVO === 'N' ? 'Inativo' : 'Ativo', telefone: valores.TELEFONE_COM, celular: valores.CELULAR, email: valores.EMAIL, cep: valores.CEP,
				endereco: valores.ENDERECO, numero: valores.NUMERO, complemento: valores.COMPLEMENTO, bairro: valores.BAIRRO, cidade: valores.CIDADE, estado: valores.ESTADO,
				fornecedor_copia_id: `${item.nome} (${item.codigo})`,
			},
		});
	});
}

/** Executa a cópia e devolve o resultado (ligados, criados e falhas com o motivo). */
async function executar(req, codigos) {
	const r = await classificar(codigos);
	const logs = [];
	const falhas = [];
	let ligados = 0;
	let criados = 0;
	for (const item of r.ligar) {
		try { await ligar(req, item, logs); ligados += 1; } catch (e) { falhas.push(`${item.codigo} - ${item.nome}: ${e.message}`); }
	}
	for (const item of r.criar) {
		try { await criar(req, item, logs); criados += 1; } catch (e) { falhas.push(`${item.codigo} - ${item.nome}: ${e.message}`); }
	}
	for (let i = 0; i < logs.length; i += 200) await auditoria.registrarLote(req, logs.slice(i, i + 200));
	if (ligados + criados) {
		// Mesma linha que o desktop grava (Cad.Log('1', ...)), com o total da rotina
		await auditoria.logDesktop(req, '1', `Cópia de fornecedores para clientes pelo MaestriaTech: ${criados} cliente(s) cadastrado(s), ${ligados} ligado(s) ao fornecedor de mesmo CPF/CNPJ`);
	}
	return { total: codigos.length, ligados, criados, ignorados: r.ignorar.length, falhas };
}

const textoResultado = (x) => [
	`${x.criados.toLocaleString('pt-BR')} cliente(s) cadastrado(s) a partir dos fornecedores`,
	`${x.ligados.toLocaleString('pt-BR')} fornecedor(es) ligado(s) ao cliente de mesmo CPF/CNPJ`,
	`${x.ignorados.toLocaleString('pt-BR')} ignorado(s)`,
	x.falhas.length ? `${x.falhas.length} não copiado(s): ${x.falhas.slice(0, 20).join('; ')}${x.falhas.length > 20 ? '…' : ''}` : '',
].filter(Boolean).join('. ') + '.';

/** POST /fornecedor/copiar-clientes — liga e cria os clientes; muitos registros rodam em segundo plano com aviso no sino. */
module.exports.copiar = async function (req, res) {
	try {
		const codigos = await pedido(req, res);
		if (!codigos) return;
		const previa = await classificar(codigos);
		if (previa.ligar.length + previa.criar.length > LIMITE_IMEDIATO) {
			const id = await notificacao.criar(req.userId, {
				tipo: 'AVISO', situacao: 'P', titulo: 'Copiando fornecedores para clientes',
				mensagem: `Copiando ${(previa.ligar.length + previa.criar.length).toLocaleString('pt-BR')} fornecedores para o cadastro de clientes. Você será avisado ao terminar.`,
				link: 'general/clients',
			});
			res.status(202).json({ segundo_plano: true, notificacao: id, message: 'A cópia continua em segundo plano; o sino avisa quando terminar.' });
			try {
				const x = await executar(req, codigos);
				await notificacao.concluir(id, { situacao: 'C', titulo: 'Cópia de fornecedores para clientes concluída', mensagem: textoResultado(x) });
			} catch (erro) {
				console.error('Erro na cópia de fornecedores para clientes (segundo plano):', erro);
				await notificacao.concluir(id, { situacao: 'E', titulo: 'Erro na cópia de fornecedores para clientes', mensagem: `A cópia parou com erro: ${erro.message || erro}. O que já foi gravado continua; rode de novo para completar.` }).catch(() => {});
			}
			return;
		}
		const x = await executar(req, codigos);
		res.json({ ...x, message: textoResultado(x) });
	} catch (erro) {
		console.error('Erro na cópia de fornecedores para clientes:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao copiar os fornecedores para clientes.' });
	}
};

module.exports.MOTIVOS = MOTIVOS;
