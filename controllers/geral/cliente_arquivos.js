const fs = require('fs');
const path = require('path');
const formidable = require('formidable');
const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const fotosProduto = require('../compra/produto_fotos');
const miniatura = require('../../services/compras/produto_miniatura');
const regras = require('../../services/geral/cliente_arquivos_regras');

/*
 * Fotos, anexos e produtos que o cliente possui (abas Fotos e Anexos do cadastro de clientes do SAX desktop,
 * _Shared/CADCLIENTES.pas, e o cadastro de produtos do cliente, _Shared/CadProdClie.pas), gravados nas mesmas
 * tabelas e do mesmo jeito para o desktop continuar vendo. Cada ação grava na hora (não depende do Salvar da tela).
 *
 *   GET    /cliente/:id/fotos                    001.01  relação (sem o conteúdo) + onde as fotos ficam
 *   GET    /cliente/:id/fotos/:foto              001.01  imagem (?largura= miniatura JPEG)
 *   POST   /cliente/:id/fotos                    001.03  multipart "foto" (JPG, PNG ou WEBP até 5 MB) + "descricao"
 *   PUT    /cliente/:id/fotos/:foto              001.03  { descricao }
 *   DELETE /cliente/:id/fotos/:foto              001.03  remove e renumera (como o Renumerar do desktop)
 *   GET    /cliente/:id/anexos                   001.01  relação (sem o conteúdo)
 *   GET    /cliente/:id/anexos/:anexo            001.01  arquivo (?baixar=1 para download); gravado no computador: 422
 *   POST   /cliente/:id/anexos                   001.34  multipart "arquivo" + "descricao" (obrigatória)
 *   PUT    /cliente/:id/anexos/:anexo            001.34  { descricao }
 *   DELETE /cliente/:id/anexos/:anexo            001.34
 *   GET    /cliente/:id/produtos_possui          001.13  itens + regras dos parâmetros (+ máquinas e marcas no modo máquina)
 *   POST   /cliente/:id/produtos_possui          001.13
 *   PUT    /cliente/:id/produtos_possui/:item    001.13  (:item = prod_clie.CODIGO)
 *   DELETE /cliente/:id/produtos_possui/:item    001.13  usado em orçamento/OS: 409
 *
 * Cliente de outro vendedor: consultar exige 001.22 e gravar 001.18 (as mesmas regras de GET/PUT /cliente/:id).
 * Fotos: parâmetro GRAVAR_FOTO como nas fotos de produto (controllers/compra/produto_fotos.js): no banco (o desktop
 * só lê JPG, por isso toda foto é convertida para JPG) ou arquivo na pasta de fotos, quando a API a enxerga.
 * Anexos: o SAX Web grava sempre no banco (BLOB_ANEXO); os gravados pelo desktop no computador (CAMINHO) ficam
 * só listados, com o caminho, porque o arquivo não está no servidor.
 * Auditoria: no próprio cliente (cad_clie), para aparecer no "Histórico de alterações" da tela.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PROD = () => bancoEmpresa.banco('producao');
const consultar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, transaction });
const inserir = async (sql, replacements = {}, transaction) => Number((await publico.query(sql, { replacements, transaction, type: QueryTypes.INSERT }))[0]) || 0;

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 001 - Cadastro';
const PERM = {
	consultar: { codigo: '001.01', nome: 'Consultar', acao: 'consultar clientes' },
	fotos: { codigo: '001.03', nome: 'Alterar', acao: 'incluir, alterar ou remover fotos de clientes' },
	anexos: { codigo: '001.34', nome: 'Alterar/Atualizar Anexos', acao: 'incluir, alterar ou remover anexos de clientes' },
	produtos: { codigo: '001.13', nome: 'Produtos que o cliente possui', acao: 'ver ou alterar os produtos que o cliente possui' },
	detalhesOutros: { codigo: '001.22', nome: 'Consultar detalhes de clientes de outros vendedores', acao: 'consultar clientes de outros vendedores' },
	outros: { codigo: '001.18', nome: 'Ver clientes de outros vendedores', acao: 'alterar clientes de outros vendedores' },
};

function semPermissao(res, p) {
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.nome} (${p.codigo})</small>`,
	});
}

const tem = async (req, codigo) => req.supervisor === 'S' || helper.verificarPermissao(codigo, req.userId);
// Quem não é vendedor (ou é supervisor) vê os clientes de todos os vendedores, como na listagem de clientes
async function acessoTotal(req, codigo) {
	const vendedor = String(req.tipo || '').trim().toUpperCase() === 'V';
	return !vendedor || req.supervisor === 'S' || helper.verificarPermissao(codigo, req.userId);
}

/**
 * Confere a permissão e o acesso ao cliente da rota; devolve { codigo, nome } ou null (resposta de erro já enviada).
 * gravar: cliente de outro vendedor exige 001.18 (senão 001.22).
 */
async function clienteDaRota(req, res, permissao, gravar = false) {
	if (!(await tem(req, permissao.codigo))) { semPermissao(res, permissao); return null; }
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [c] = codigo ? await consultar('SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(APELIDO) apelido, VENDEDOR vendedor FROM cad_clie WHERE CODIGO = :codigo', { codigo }) : [];
	if (!c) { res.status(404).json({ message: 'Cliente não encontrado.' }); return null; }
	const outro = gravar ? PERM.outros : PERM.detalhesOutros;
	if (String(c.vendedor || 0) !== String(req.userId) && !(await acessoTotal(req, outro.codigo))) { semPermissao(res, outro); return null; }
	return { codigo: c.codigo, nome: c.apelido || c.nome };
}

const registrar = (req, cliente, antes, depois, rotulos) => auditoria.registrar(req, {
	tabela: 'cad_clie', entidade: 'Cliente', registroId: cliente.codigo, acao: 'A', antes, depois, rotulos, descricao: cliente.nome,
}).catch((e) => console.error('[cliente_arquivos] auditoria:', e.message));

/** Lê o multipart (um arquivo + campos) com o limite de tamanho; { campos, arquivo } ou lança { status, message }. */
function lerFormulario(req, nomeArquivo) {
	return new Promise((resolve, reject) => {
		const form = new formidable.IncomingForm({ maxFileSize: regras.TAMANHO_MAXIMO, maxFiles: 1 });
		form.parse(req, (erro, campos, arquivos) => {
			if (erro) return reject({ status: 422, message: 'O arquivo deve ter até 5 MB.' });
			const arquivo = arquivos && (arquivos[nomeArquivo] || Object.values(arquivos)[0]);
			resolve({ campos: campos || {}, arquivo: Array.isArray(arquivo) ? arquivo[0] : arquivo });
		});
	});
}
const campo = (campos, nome) => {
	const v = campos[nome];
	return String(Array.isArray(v) ? v[0] : (v ?? '')).trim();
};
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};
const tratarErro = (res, onde) => (erro) => {
	if (erro && erro.status) return res.status(erro.status).json({ message: erro.message });
	console.error(`[cliente_arquivos] ${onde}:`, erro);
	res.status(500).json({ message: `Erro ao ${onde}. Nada foi gravado.` });
};

// ===================================================== Fotos =====================================================

/** Onde as fotos ficam, para o aviso da tela (parâmetro GRAVAR_FOTO). */
function situacaoFotos(cfg) {
	if (cfg.modo === 'I') return { modo: 'I', texto: 'As fotos ficam gravadas no banco de dados, como no SAX desktop (convertidas para JPG, o formato que o desktop exibe).', aviso: '' };
	if (cfg.acessivel) return { modo: 'C', texto: 'As fotos são copiadas para a pasta de fotos do SAX desktop, como ele faz.', aviso: '' };
	return {
		modo: 'C', texto: '',
		aviso: 'Com as fotos gravadas como arquivo na pasta (Parâmetros > Parâmetros do sistema > Como gravar as fotos), o servidor do SAX Web não tem acesso à pasta de fotos: as fotos incluídas aqui ficam no banco de dados e o SAX desktop não as exibe. Para o desktop exibir, inclua a foto pelo SAX desktop ou peça ao suporte para dar acesso à pasta ao servidor do SAX Web.',
	};
}

async function listarFotos(cliente, transaction) {
	const linhas = await consultar(`SELECT CODIGO codigo, SEQ seq, DESCRICAO descricao, LENGTH(FOTO) tamanho, IF(LENGTH(FOTO) <= 255, FOTO, NULL) curto
		FROM fotos_clie WHERE CLIENTE = :cliente ORDER BY SEQ`, { cliente }, transaction);
	return linhas.map(({ curto, ...f }) => {
		const c = fotosProduto.conteudoFoto(curto);
		return { codigo: f.codigo, seq: f.seq, descricao: f.descricao || '', tamanho: Number(f.tamanho) || 0, arquivo: c.tipo === 'arquivo' ? c.nome : '' };
	});
}

/** Renumera 1, 2, 3... na ordem atual (o desktop regrava a sequência ao remover um item). */
async function renumerarFotos(cliente, transaction) {
	const linhas = await consultar('SELECT CODIGO codigo FROM fotos_clie WHERE CLIENTE = :cliente ORDER BY SEQ', { cliente }, transaction);
	await executar('UPDATE fotos_clie SET SEQ = SEQ + 100000 WHERE CLIENTE = :cliente', { cliente }, transaction);
	for (const [i, l] of linhas.entries()) await executar('UPDATE fotos_clie SET SEQ = :seq WHERE CODIGO = :codigo', { seq: i + 1, codigo: l.codigo }, transaction);
}

module.exports.fotos = async function (req, res) {
	try {
		const cliente = await clienteDaRota(req, res, PERM.consultar);
		if (!cliente) return;
		res.json({ itens: await listarFotos(cliente.codigo), situacao: situacaoFotos(await fotosProduto.configuracao()) });
	} catch (e) { tratarErro(res, 'listar as fotos')(e); }
};

module.exports.foto = async function (req, res) {
	try {
		const cliente = await clienteDaRota(req, res, PERM.consultar);
		if (!cliente) return;
		const [f] = await consultar('SELECT FOTO foto FROM fotos_clie WHERE CODIGO = :id AND CLIENTE = :cliente', { id: Number(req.params.foto) || 0, cliente: cliente.codigo });
		if (!f) return res.status(404).json({ message: 'Foto não encontrada.' });
		const c = fotosProduto.conteudoFoto(f.foto);
		let imagem = null;
		if (c.tipo === 'imagem') imagem = { buffer: c.buffer, mime: c.mime };
		else if (c.tipo === 'arquivo') imagem = await fotosProduto.lerArquivo(c.nome);
		if (!imagem) {
			return res.status(404).json({ message: c.tipo === 'arquivo' ? `A foto está na pasta de fotos do SAX desktop (${c.nome}) e o servidor do SAX Web não tem acesso a ela.` : 'Foto sem imagem.' });
		}
		return await miniatura.responder(req, res, imagem);
	} catch (e) { tratarErro(res, 'abrir a foto')(e); }
};

/** Converte para JPG (o desktop lê as fotos com TJPEGImage), corrige a rotação e limita a 1600 px. */
async function paraJpeg(buffer) {
	const sharp = require('sharp');
	return sharp(buffer).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
}

module.exports.fotoIncluir = async function (req, res) {
	let arquivoGravado = '';
	let cfg = null;
	let temporario = null;
	try {
		const cliente = await clienteDaRota(req, res, PERM.fotos, true);
		if (!cliente) return;
		const { campos, arquivo } = await lerFormulario(req, 'foto');
		temporario = arquivo;
		if (!arquivo) return res.status(422).json({ message: 'Escolha a foto.' });
		const original = fs.readFileSync(arquivo.filepath);
		if (!['image/jpeg', 'image/png', 'image/webp'].includes(fotosProduto.tipoImagem(original))) {
			return res.status(422).json({ message: 'Envie a foto em JPG, PNG ou WEBP.' });
		}
		const descricao = (campo(campos, 'descricao') || regras.limparNome(String(arquivo.originalFilename || 'Foto').replace(/\.[^.]+$/, ''))).slice(0, 50);
		if (campo(campos, 'descricao').length > 50) return res.status(422).json({ message: 'Descrição: até 50 caracteres.' });
		let jpeg;
		try { jpeg = await paraJpeg(original); } catch (e) { return res.status(422).json({ message: 'Não foi possível ler a imagem. Envie outra foto em JPG, PNG ou WEBP.' }); }

		cfg = await fotosProduto.configuracao();
		// Mesma foto já incluída (o desktop confere a imagem na lista)
		if (!(cfg.modo === 'C' && cfg.acessivel)) {
			const [repetida] = await consultar('SELECT SEQ seq FROM fotos_clie WHERE CLIENTE = :cliente AND FOTO = :foto LIMIT 1', { cliente: cliente.codigo, foto: jpeg });
			if (repetida) return res.status(409).json({ message: `Esta foto já está incluída no cliente (item ${String(repetida.seq).padStart(3, '0')}).` });
		}
		let valor = jpeg;
		if (cfg.modo === 'C' && cfg.acessivel) {
			arquivoGravado = regras.nomeArquivoFoto(cliente.codigo);
			fs.writeFileSync(path.join(cfg.pasta, arquivoGravado), jpeg);
			valor = arquivoGravado;
		}
		await publico.transaction(async (t) => {
			const [{ seq }] = await consultar('SELECT COALESCE(MAX(SEQ), 0) + 1 seq FROM fotos_clie WHERE CLIENTE = :cliente FOR UPDATE', { cliente: cliente.codigo }, t);
			await executar('INSERT INTO fotos_clie (CLIENTE, SEQ, DESCRICAO, FOTO) VALUES (:cliente, :seq, :descricao, :foto)', { cliente: cliente.codigo, seq, descricao, foto: valor }, t);
		});
		arquivoGravado = '';
		await registrar(req, cliente, { foto_incluida: '' }, { foto_incluida: descricao }, { foto_incluida: 'Foto incluída' });
		res.status(201).json({ message: 'Foto incluída.', itens: await listarFotos(cliente.codigo) });
	} catch (e) {
		if (arquivoGravado && cfg) fs.unlink(path.join(cfg.pasta, arquivoGravado), () => {});
		tratarErro(res, 'incluir a foto')(e);
	} finally {
		if (temporario && temporario.filepath) fs.unlink(temporario.filepath, () => {});
	}
};

module.exports.fotoAlterar = async function (req, res) {
	try {
		const cliente = await clienteDaRota(req, res, PERM.fotos, true);
		if (!cliente) return;
		const id = Number(req.params.foto) || 0;
		const [f] = await consultar('SELECT DESCRICAO descricao, SEQ seq FROM fotos_clie WHERE CODIGO = :id AND CLIENTE = :cliente', { id, cliente: cliente.codigo });
		if (!f) return res.status(404).json({ message: 'Foto não encontrada.' });
		const descricao = String((req.body && req.body.descricao) ?? '').trim();
		if (descricao.length > 50) return res.status(422).json({ message: 'Descrição: até 50 caracteres.' });
		await executar('UPDATE fotos_clie SET DESCRICAO = :descricao WHERE CODIGO = :id', { descricao, id });
		const rotulo = `Foto ${String(f.seq).padStart(3, '0')}: descrição`;
		await registrar(req, cliente, { foto_descricao: f.descricao }, { foto_descricao: descricao }, { foto_descricao: rotulo });
		res.json({ message: 'Descrição da foto alterada.', itens: await listarFotos(cliente.codigo) });
	} catch (e) { tratarErro(res, 'alterar a foto')(e); }
};

module.exports.fotoRemover = async function (req, res) {
	try {
		const cliente = await clienteDaRota(req, res, PERM.fotos, true);
		if (!cliente) return;
		const id = Number(req.params.foto) || 0;
		const foto = (await listarFotos(cliente.codigo)).find((f) => f.codigo === id);
		if (!foto) return res.status(404).json({ message: 'Foto não encontrada.' });
		await publico.transaction(async (t) => {
			await executar('DELETE FROM fotos_clie WHERE CODIGO = :id AND CLIENTE = :cliente', { id, cliente: cliente.codigo }, t);
			await renumerarFotos(cliente.codigo, t);
		});
		// Arquivo gravado pelo SAX Web na pasta de fotos sai junto; os do desktop ficam (podem ser usados em outro lugar)
		if (foto.arquivo && regras.arquivoFotoDoCliente(foto.arquivo, cliente.codigo)) {
			const cfg = await fotosProduto.configuracao();
			if (cfg.acessivel) fs.unlink(path.join(cfg.pasta, path.basename(foto.arquivo)), () => {});
		}
		await registrar(req, cliente, { foto_removida: foto.descricao || `Foto ${foto.seq}` }, { foto_removida: '' }, { foto_removida: 'Foto removida' });
		res.json({ message: 'Foto removida.', itens: await listarFotos(cliente.codigo) });
	} catch (e) { tratarErro(res, 'remover a foto')(e); }
};

// ===================================================== Anexos ====================================================

async function listarAnexos(cliente) {
	const linhas = await consultar(`SELECT ID_ANEXO id, DESCRICAO descricao, TIPO_ARQUIVO tipo_arquivo, DATA_CADASTRO data_cadastro, DATA_ALTERACAO data_alteracao,
			TIPO_ARMAZENAMENTO armazenamento, PATH_ANEXO path_anexo, NOME_ARQUIVO nome_arquivo, COALESCE(LENGTH(BLOB_ANEXO), 0) tamanho
		FROM ${PRI()}.anexos_cliente WHERE LIG_ID_CLIENTE = :cliente ORDER BY ID_ANEXO`, { cliente });
	return linhas.map((a) => {
		const noComputador = String(a.armazenamento || 'BANCO').toUpperCase() === 'CAMINHO';
		return {
			id: a.id,
			descricao: a.descricao || '',
			tipo: String(a.tipo_arquivo || '').trim().replace(/^\./, '').toUpperCase(),
			data_cadastro: dataIso(a.data_cadastro),
			data_alteracao: dataIso(a.data_alteracao),
			armazenamento: noComputador ? 'CAMINHO' : 'BANCO',
			nome_arquivo: regras.nomeDownload(a),
			tamanho: Number(a.tamanho) || 0,
			disponivel: !noComputador && Number(a.tamanho) > 0,
			caminho: noComputador ? regras.caminhoAnexo(a) : '',
		};
	});
}

async function anexoDaRota(req, cliente) {
	const [a] = await consultar(`SELECT ID_ANEXO id, DESCRICAO descricao, TIPO_ARQUIVO tipo_arquivo, TIPO_ARMAZENAMENTO armazenamento, PATH_ANEXO path_anexo, NOME_ARQUIVO nome_arquivo
		FROM ${PRI()}.anexos_cliente WHERE ID_ANEXO = :id AND LIG_ID_CLIENTE = :cliente`, { id: Number(req.params.anexo) || 0, cliente: cliente.codigo });
	return a || null;
}

module.exports.anexos = async function (req, res) {
	try {
		const cliente = await clienteDaRota(req, res, PERM.consultar);
		if (!cliente) return;
		res.json({ itens: await listarAnexos(cliente.codigo), formatos: regras.FORMATOS_ANEXO, tamanho_maximo: regras.TAMANHO_MAXIMO });
	} catch (e) { tratarErro(res, 'listar os anexos')(e); }
};

module.exports.anexo = async function (req, res) {
	try {
		const cliente = await clienteDaRota(req, res, PERM.consultar);
		if (!cliente) return;
		const a = await anexoDaRota(req, cliente);
		if (!a) return res.status(404).json({ message: 'Anexo não encontrado.' });
		if (String(a.armazenamento || '').toUpperCase() === 'CAMINHO') {
			return res.status(422).json({ message: `Este anexo não está no banco de dados: o SAX desktop o gravou como arquivo guardado no computador: ${regras.caminhoAnexo(a)}. Abra-o pelo SAX desktop no computador onde ele foi incluído.` });
		}
		const [c] = await consultar(`SELECT BLOB_ANEXO conteudo FROM ${PRI()}.anexos_cliente WHERE ID_ANEXO = :id`, { id: a.id });
		const conteudo = c && c.conteudo ? (Buffer.isBuffer(c.conteudo) ? c.conteudo : Buffer.from(c.conteudo)) : null;
		if (!conteudo || !conteudo.length) return res.status(404).json({ message: 'O anexo está sem conteúdo.' });
		const nome = regras.nomeDownload(a);
		res.setHeader('Content-Type', regras.mimeAnexo(a.tipo_arquivo, conteudo));
		res.setHeader('Content-Disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename="${nome.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(nome)}`);
		res.setHeader('Cache-Control', 'private, no-store');
		res.send(conteudo);
	} catch (e) { tratarErro(res, 'abrir o anexo')(e); }
};

module.exports.anexoIncluir = async function (req, res) {
	let temporario = null;
	try {
		const cliente = await clienteDaRota(req, res, PERM.anexos, true);
		if (!cliente) return;
		const { campos, arquivo } = await lerFormulario(req, 'arquivo');
		temporario = arquivo;
		const descricao = campo(campos, 'descricao');
		const erros = [];
		if (!descricao) erros.push('Descrição: obrigatória.');
		else if (descricao.length > 50) erros.push('Descrição: até 50 caracteres.');
		if (!arquivo) erros.push('Arquivo: escolha o arquivo.');
		let conteudo = null;
		let tipo = null;
		if (arquivo) {
			conteudo = fs.readFileSync(arquivo.filepath);
			tipo = conteudo.length ? regras.tipoAnexo(conteudo, arquivo.originalFilename) : null;
			if (!conteudo.length) erros.push('Arquivo: vazio.');
			else if (!tipo) erros.push(`Arquivo: envie ${regras.FORMATOS_ANEXO}.`);
		}
		if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });
		const nome = regras.nomeArquivoAnexo(cliente.codigo, descricao, tipo.ext);
		const id = await inserir(`INSERT INTO ${PRI()}.anexos_cliente (LIG_ID_CLIENTE, DESCRICAO, TIPO_ARQUIVO, BLOB_ANEXO, DATA_CADASTRO, DATA_ALTERACAO, TIPO_ARMAZENAMENTO, PATH_ANEXO, NOME_ARQUIVO)
			VALUES (:cliente, :descricao, :tipo, :conteudo, CURDATE(), CURDATE(), 'BANCO', '', :nome)`, { cliente: cliente.codigo, descricao, tipo: tipo.ext, conteudo, nome });
		await registrar(req, cliente, { anexo_incluido: '' }, { anexo_incluido: `${descricao} (${tipo.ext.slice(1)})` }, { anexo_incluido: 'Anexo incluído' });
		res.status(201).json({ message: 'Anexo incluído.', id: id || null, itens: await listarAnexos(cliente.codigo) });
	} catch (e) {
		tratarErro(res, 'incluir o anexo')(e);
	} finally {
		if (temporario && temporario.filepath) fs.unlink(temporario.filepath, () => {});
	}
};

module.exports.anexoAlterar = async function (req, res) {
	try {
		const cliente = await clienteDaRota(req, res, PERM.anexos, true);
		if (!cliente) return;
		const a = await anexoDaRota(req, cliente);
		if (!a) return res.status(404).json({ message: 'Anexo não encontrado.' });
		const descricao = String((req.body && req.body.descricao) ?? '').trim();
		if (!descricao) return res.status(422).json({ message: 'Descrição: obrigatória.' });
		if (descricao.length > 50) return res.status(422).json({ message: 'Descrição: até 50 caracteres.' });
		// O nome do arquivo segue a descrição só nos gravados no banco (no computador, o nome é o do arquivo na pasta)
		const noBanco = String(a.armazenamento || 'BANCO').toUpperCase() !== 'CAMINHO';
		const ext = String(a.tipo_arquivo || '').trim().startsWith('.') ? String(a.tipo_arquivo).trim().toUpperCase() : regras.extensaoDe(a.nome_arquivo);
		await executar(`UPDATE ${PRI()}.anexos_cliente SET DESCRICAO = :descricao, DATA_ALTERACAO = CURDATE()${noBanco ? ', NOME_ARQUIVO = :nome' : ''} WHERE ID_ANEXO = :id`,
			{ descricao, id: a.id, nome: regras.nomeArquivoAnexo(cliente.codigo, descricao, ext) });
		await registrar(req, cliente, { anexo_descricao: a.descricao }, { anexo_descricao: descricao }, { anexo_descricao: 'Anexo: descrição' });
		res.json({ message: 'Descrição do anexo alterada.', itens: await listarAnexos(cliente.codigo) });
	} catch (e) { tratarErro(res, 'alterar o anexo')(e); }
};

module.exports.anexoRemover = async function (req, res) {
	try {
		const cliente = await clienteDaRota(req, res, PERM.anexos, true);
		if (!cliente) return;
		const a = await anexoDaRota(req, cliente);
		if (!a) return res.status(404).json({ message: 'Anexo não encontrado.' });
		await executar(`DELETE FROM ${PRI()}.anexos_cliente WHERE ID_ANEXO = :id AND LIG_ID_CLIENTE = :cliente`, { id: a.id, cliente: cliente.codigo });
		await registrar(req, cliente, { anexo_removido: a.descricao || a.nome_arquivo }, { anexo_removido: '' }, { anexo_removido: 'Anexo removido' });
		res.json({ message: 'Anexo removido.', itens: await listarAnexos(cliente.codigo) });
	} catch (e) { tratarErro(res, 'remover o anexo')(e); }
};

// ======================================== Produtos que o cliente possui ==========================================

/** Parâmetros do cadastro (principal.parametros); colunas que faltarem na base valem como "não". */
async function parametrosProduto() {
	const existentes = (await consultar(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'parametros'`,
		{ banco: `${bancoEmpresa.prefixo()}_principal` })).map((l) => String(l.c).toUpperCase());
	const colunas = regras.PARAMETROS_PRODUTO.filter((c) => existentes.includes(c));
	if (!colunas.length) return regras.regrasProduto({});
	const [linha] = await consultar(`SELECT ${colunas.join(', ')} FROM ${PRI()}.parametros LIMIT 1`);
	return regras.regrasProduto(linha || {});
}

async function listarProdutos(cliente) {
	const linhas = await consultar(`SELECT pc.ID id, pc.CODIGO codigo, pc.PRODUTO produto, TRIM(p.DESCRICAO) produto_descricao, pc.DESCRICAO descricao,
			pc.PATRIMONIO patrimonio, pc.SERIE serie, pc.MODELO modelo, pc.VOLTAGEM voltagem, pc.COR cor, pc.ACESSORIO acessorio,
			pc.OBSERVACAO_CLIENTE observacao_cliente, pc.OBSERVACAO_OFICINA observacao_oficina, pc.DEFEITO defeito,
			COALESCE(pc.MAQUINA_ID, 0) maquina, COALESCE(pc.MARCA_ID, 0) marca, TRIM(m.DESCRICAO) marca_descricao
		FROM prod_clie pc
		LEFT JOIN cad_prod p ON p.CODIGO = pc.PRODUTO AND pc.PRODUTO > 0
		LEFT JOIN cad_pmar m ON m.CODIGO = pc.MARCA_ID AND pc.MARCA_ID > 0
		WHERE pc.CLIENTE = :cliente ORDER BY pc.DESCRICAO, pc.CODIGO`, { cliente });
	const maquinas = [...new Set(linhas.map((l) => Number(l.maquina)).filter(Boolean))];
	const nomes = new Map();
	if (maquinas.length) {
		const ms = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM ${PROD()}.maquinas WHERE CODIGO IN (:maquinas)`, { maquinas }).catch(() => []);
		ms.forEach((m) => nomes.set(Number(m.codigo), m.descricao));
	}
	return linhas.map((l) => ({
		...l,
		produto: Number(l.produto) || 0, maquina: Number(l.maquina) || 0, marca: Number(l.marca) || 0,
		produto_descricao: l.produto_descricao || '', marca_descricao: l.marca_descricao || '',
		maquina_descricao: nomes.get(Number(l.maquina)) || '',
	}));
}

/** Máquinas (PPCP) e marcas para o modo "máquina" do parâmetro PRODUTO_CLIENTE_ORDEM_SERVICO. */
async function opcoesMaquina() {
	const [maquinas, marcas] = await Promise.all([
		consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM ${PROD()}.maquinas ORDER BY DESCRICAO`).catch(() => []),
		consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM cad_pmar ORDER BY DESCRICAO'),
	]);
	return { maquinas, marcas };
}

const ROTULOS_PRODUTO = {
	produto: 'Produto similar', maquina: 'Máquina/produto similar', marca: 'Marca',
	...Object.fromEntries(Object.entries(regras.CAMPOS_PRODUTO).map(([k, c]) => [k, c.rotulo])),
};

/** Itens para o log: prefixados com o código do item, para o histórico do cliente dizer de qual produto é. */
function paraLog(item, nomes = {}) {
	if (!item) return {};
	const saida = {};
	for (const k of Object.keys(ROTULOS_PRODUTO)) {
		let v = item[k];
		if (k === 'produto' && Number(v)) v = `${v} - ${nomes.produto || item.produto_descricao || ''}`.trim();
		else if (k === 'maquina' && Number(v)) v = `${v} - ${nomes.maquina || item.maquina_descricao || ''}`.trim();
		else if (k === 'marca' && Number(v)) v = `${v} - ${nomes.marca || item.marca_descricao || ''}`.trim();
		else if (['produto', 'maquina', 'marca'].includes(k)) v = '';
		saida[`produto_possui_${k}`] = v ?? '';
	}
	return saida;
}
const rotulosLog = (codigo) => Object.fromEntries(Object.entries(ROTULOS_PRODUTO).map(([k, r]) => [`produto_possui_${k}`, `Produto que possui ${codigo}: ${r}`]));

/** Confere vínculos e repetições como o CadProdClie.pas; devolve { erros, nomes }. A descrição pode vir do vínculo. */
async function conferirProduto(cliente, dados, regrasP, codigoAtual = 0) {
	const erros = [];
	const nomes = {};
	if (dados.produto) {
		const [p] = await consultar('SELECT TRIM(DESCRICAO) descricao FROM cad_prod WHERE CODIGO = :c', { c: dados.produto });
		if (!p) erros.push(`Produto similar: o produto ${dados.produto} não existe.`);
		else { nomes.produto = p.descricao; if (!dados.descricao) dados.descricao = String(p.descricao || '').slice(0, 100); }
	}
	if (dados.maquina) {
		const [m] = await consultar(`SELECT TRIM(DESCRICAO) descricao FROM ${PROD()}.maquinas WHERE CODIGO = :c`, { c: dados.maquina }).catch(() => []);
		if (!m) erros.push(`Máquina/produto similar: a máquina ${dados.maquina} não existe.`);
		else { nomes.maquina = m.descricao; if (!dados.descricao) dados.descricao = String(m.descricao || '').slice(0, 100); }
	}
	if (dados.marca) {
		const [m] = await consultar('SELECT TRIM(DESCRICAO) descricao FROM cad_pmar WHERE CODIGO = :c', { c: dados.marca });
		if (!m) erros.push(`Marca: a marca ${dados.marca} não existe.`);
		else nomes.marca = m.descricao;
	}
	erros.push(...regras.faltando(dados, regrasP));
	if (!erros.length) {
		// Repetidos (sem diferenciar maiúsculas): mesma descrição e série, mesmo produto ou mesma máquina
		const [igual] = await consultar('SELECT CODIGO codigo FROM prod_clie WHERE CLIENTE = :cliente AND LOWER(DESCRICAO) = LOWER(:descricao) AND LOWER(SERIE) = LOWER(:serie) AND CODIGO <> :atual LIMIT 1',
			{ cliente, descricao: dados.descricao, serie: dados.serie, atual: codigoAtual });
		if (igual) erros.push(`Este produto já está cadastrado para o cliente com o cód. ${igual.codigo} (mesma descrição e série).`);
		if (dados.produto) {
			const [r] = await consultar('SELECT CODIGO codigo FROM prod_clie WHERE CLIENTE = :cliente AND PRODUTO = :produto AND CODIGO <> :atual LIMIT 1', { cliente, produto: dados.produto, atual: codigoAtual });
			if (r) erros.push(`Este produto similar já está associado ao produto do cliente de cód. ${r.codigo}.`);
		}
		if (dados.maquina) {
			const [r] = await consultar('SELECT CODIGO codigo FROM prod_clie WHERE CLIENTE = :cliente AND MAQUINA_ID = :maquina AND CODIGO <> :atual LIMIT 1', { cliente, maquina: dados.maquina, atual: codigoAtual });
			if (r) erros.push(`Esta máquina/produto similar já está associada ao produto do cliente de cód. ${r.codigo}.`);
		}
	}
	return { erros, nomes };
}

const valoresProduto = (d, regrasP) => ({
	produto: d.produto || 0,
	descricao: d.descricao, patrimonio: d.patrimonio, serie: d.serie, modelo: d.modelo, voltagem: d.voltagem, cor: d.cor, acessorio: d.acessorio,
	observacao_cliente: d.observacao_cliente, observacao_oficina: d.observacao_oficina, defeito: d.defeito,
	maquina: regrasP.modo === 'MAQUINA' ? d.maquina || 0 : null,
	marca: regrasP.modo === 'MAQUINA' ? d.marca || 0 : null,
});

module.exports.produtos = async function (req, res) {
	try {
		const cliente = await clienteDaRota(req, res, PERM.produtos);
		if (!cliente) return;
		const regrasP = await parametrosProduto();
		res.json({
			itens: await listarProdutos(cliente.codigo),
			regras: { ...regrasP, tamanhos: Object.fromEntries(Object.entries(regras.CAMPOS_PRODUTO).map(([k, c]) => [k, c.max])) },
			...(regrasP.modo === 'MAQUINA' ? await opcoesMaquina() : {}),
		});
	} catch (e) { tratarErro(res, 'listar os produtos que o cliente possui')(e); }
};

module.exports.produtoIncluir = async function (req, res) {
	try {
		const cliente = await clienteDaRota(req, res, PERM.produtos, true);
		if (!cliente) return;
		const regrasP = await parametrosProduto();
		const { dados, erros } = regras.validarProduto(req.body, regrasP);
		if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });
		const conferido = await conferirProduto(cliente.codigo, dados, regrasP);
		if (conferido.erros.length) return res.status(422).json({ message: conferido.erros.join(' '), erros: conferido.erros });
		let codigo = 0;
		await publico.transaction(async (t) => {
			// Como o desktop: CODIGO recebe o mesmo número do ID (ele usa o Auto_increment da tabela)
			const temporario = -((Date.now() % 1000000000) + Math.floor(Math.random() * 1000));
			const id = await inserir(`INSERT INTO prod_clie (CLIENTE, CODIGO, PRODUTO, DESCRICAO, PATRIMONIO, SERIE, MODELO, VOLTAGEM, COR, ACESSORIO, OBSERVACAO_CLIENTE, OBSERVACAO_OFICINA, DEFEITO, MAQUINA_ID, MARCA_ID)
				VALUES (:cliente, :temporario, :produto, :descricao, :patrimonio, :serie, :modelo, :voltagem, :cor, :acessorio, :observacao_cliente, :observacao_oficina, :defeito, :maquina, :marca)`,
			{ cliente: cliente.codigo, temporario, ...valoresProduto(dados, regrasP) }, t);
			codigo = Number(id);
			await executar('UPDATE prod_clie SET CODIGO = :codigo WHERE ID = :codigo', { codigo }, t);
		});
		await registrar(req, cliente, {}, paraLog({ ...dados }, conferido.nomes), rotulosLog(codigo));
		res.status(201).json({ message: `Produto do cliente incluído (cód. ${codigo}).`, codigo, itens: await listarProdutos(cliente.codigo) });
	} catch (e) { tratarErro(res, 'incluir o produto do cliente')(e); }
};

async function itemDaRota(req, cliente) {
	const item = Number(req.params.item) || 0;
	return (await listarProdutos(cliente.codigo)).find((p) => Number(p.codigo) === item) || null;
}

module.exports.produtoAlterar = async function (req, res) {
	try {
		const cliente = await clienteDaRota(req, res, PERM.produtos, true);
		if (!cliente) return;
		const antes = await itemDaRota(req, cliente);
		if (!antes) return res.status(404).json({ message: 'Produto do cliente não encontrado.' });
		const regrasP = await parametrosProduto();
		const { dados, erros } = regras.validarProduto(req.body, regrasP);
		if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });
		const conferido = await conferirProduto(cliente.codigo, dados, regrasP, antes.codigo);
		if (conferido.erros.length) return res.status(422).json({ message: conferido.erros.join(' '), erros: conferido.erros });
		await executar(`UPDATE prod_clie SET PRODUTO = :produto, DESCRICAO = :descricao, PATRIMONIO = :patrimonio, SERIE = :serie, MODELO = :modelo, VOLTAGEM = :voltagem,
				COR = :cor, ACESSORIO = :acessorio, OBSERVACAO_CLIENTE = :observacao_cliente, OBSERVACAO_OFICINA = :observacao_oficina, DEFEITO = :defeito,
				MAQUINA_ID = :maquina, MARCA_ID = :marca, SINCRONIZADO = 0
			WHERE CODIGO = :codigo AND CLIENTE = :cliente`, { ...valoresProduto(dados, regrasP), codigo: antes.codigo, cliente: cliente.codigo });
		await registrar(req, cliente, paraLog(antes), paraLog({ ...dados }, conferido.nomes), rotulosLog(antes.codigo));
		res.json({ message: 'Produto do cliente alterado.', itens: await listarProdutos(cliente.codigo) });
	} catch (e) { tratarErro(res, 'alterar o produto do cliente')(e); }
};

// Onde o produto do cliente é usado (orçamento/OS e itens de orçamento/pedido); conferido antes de excluir
const USOS_PRODUTO = () => [
	{ nome: 'ordens de serviço/orçamentos', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.cad_orca WHERE CLIENTE = :cliente AND COD_PROD_OS = :codigo` },
	{ nome: 'itens de orçamentos/pedidos', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.pro_orca po JOIN ${PRI()}.cad_orca o ON o.CODIGO = po.ORCAMENTO WHERE o.CLIENTE = :cliente AND po.COD_PROD_CLIE = :codigo` },
];

module.exports.produtoRemover = async function (req, res) {
	try {
		const cliente = await clienteDaRota(req, res, PERM.produtos, true);
		if (!cliente) return;
		const antes = await itemDaRota(req, cliente);
		if (!antes) return res.status(404).json({ message: 'Produto do cliente não encontrado.' });
		const usos = [];
		for (const uso of USOS_PRODUTO()) {
			try {
				const [l] = await consultar(uso.sql, { cliente: cliente.codigo, codigo: antes.codigo });
				if (l && Number(l.qtd) > 0) usos.push(`${uso.nome} (${l.qtd})`);
			} catch (erro) {
				if (!/ER_NO_SUCH_TABLE|ER_BAD_FIELD_ERROR/.test(erro && erro.original ? erro.original.code : '')) throw erro;
			}
		}
		if (usos.length) return res.status(409).json({ message: `O produto do cliente "${antes.descricao}" (cód. ${antes.codigo}) não pode ser excluído porque é usado em: ${usos.join(', ')}.` });
		await executar('DELETE FROM prod_clie WHERE CODIGO = :codigo AND CLIENTE = :cliente', { codigo: antes.codigo, cliente: cliente.codigo });
		await registrar(req, cliente, paraLog(antes), {}, rotulosLog(antes.codigo));
		res.json({ message: 'Produto do cliente excluído.', itens: await listarProdutos(cliente.codigo) });
	} catch (e) { tratarErro(res, 'excluir o produto do cliente')(e); }
};

module.exports._internos = { situacaoFotos, paraLog, rotulosLog };
