const fs = require('fs');
const path = require('path');

/*
 * Módulos privados instalados ao lado da API (repositório saxweb-modulos). Cada módulo é uma pasta com o arquivo
 * <pasta>/api/modulo.js, que devolve o que ele oferece à API:
 *
 *   module.exports = {
 *     nome: 'exemplo',                 // chave do módulo (minúsculas): a mesma da licença e da variável EXEMPLO_ATIVO
 *     rotulo: 'Exemplo',               // nome para o usuário (mensagens de licença)
 *     rotas: () => ({ '/exemplo': router }),              // com JWT e licença conferidos antes (endpoints.js)
 *     rotasSemJwt: () => ({ '/impressao/exemplo': router }), // só o token da aplicação (agentes) e a licença
 *     parametrosEmpresa: { ler(req, res), gravar(req, res) }, // GET/PUT /modulos/<nome>/parametros (routes/geral/modulos.js)
 *     produto: { ... },                // contribuições ao cadastro de produtos (utils/extensoes_produto.js)
 *     rotinas: [{ nome, quando, trava, executar }],  // rotinas agendadas por empresa, com trava por servidor (utils/modulos_rotinas.js)
 *     pendencias: { api, nome, ... },  // pendências de integração na fila e na tela do SAX (utils/modulos_pendencias.js)
 *   };
 * No ambiente demo, <pasta>/api/demo/ambiente.sh (se existir) é lido pelo demo/subir.sh antes de subir a API (simuladores).
 *
 * A pasta vem de MODULOS_DIR (relativa à pasta da API ou absoluta; padrão ../saxweb-modulos). Sem a pasta, sem módulos:
 * a API funciona igual. Nos testes (NODE_ENV=test) só há módulos com MODULOS_DIR informado, para a suíte não depender da
 * máquina. O código do módulo chega à API pela variável SAXWEB_API_DIR (pasta desta API), definida aqui antes de carregá-lo.
 * Um módulo com erro fica de fora (com o erro no log) e não impede a API de subir.
 */

const NOME_VALIDO = /^[a-z][a-z0-9_]{1,39}$/;
const RAIZ_API = path.resolve(__dirname, '..');
let lista = null;

function pasta() {
	const informada = process.env.MODULOS_DIR;
	if (informada === undefined && process.env.NODE_ENV === 'test') return null;
	if (informada !== undefined && String(informada).trim() === '') return null;
	return path.resolve(RAIZ_API, informada || '../saxweb-modulos');
}

function carregar(dir) {
	const encontrados = [];
	let entradas = [];
	try {
		entradas = fs.readdirSync(dir, { withFileTypes: true });
	} catch (erro) {
		return encontrados;
	}
	if (!process.env.SAXWEB_API_DIR) process.env.SAXWEB_API_DIR = RAIZ_API;
	for (const entrada of entradas.sort((a, b) => a.name.localeCompare(b.name))) {
		if (!entrada.isDirectory() || entrada.name.startsWith('.')) continue;
		const arquivo = path.join(dir, entrada.name, 'api', 'modulo.js');
		if (!fs.existsSync(arquivo)) continue;
		try {
			const def = require(arquivo);
			const nome = String((def && def.nome) || '').trim();
			if (!NOME_VALIDO.test(nome)) throw new Error(`nome inválido "${nome}" (use minúsculas, números e _)`);
			if (encontrados.some((m) => m.nome === nome)) throw new Error(`módulo "${nome}" repetido`);
			encontrados.push({ ...def, nome, rotulo: def.rotulo || nome, pasta: path.join(dir, entrada.name) });
		} catch (erro) {
			console.error(`[Módulos] ${entrada.name} ignorado:`, erro && erro.message ? erro.message : erro);
		}
	}
	if (encontrados.length) console.log(`[Módulos] Instalados: ${encontrados.map((m) => m.nome).join(', ')}`);
	return encontrados;
}

/** Módulos instalados (lidos uma vez). */
function listar() {
	if (lista === null) {
		const dir = pasta();
		lista = dir ? carregar(dir) : [];
	}
	return lista;
}

const porNome = (nome) => listar().find((m) => m.nome === String(nome || '').toLowerCase()) || null;

/** Lê a pasta de novo (testes). */
function recarregar() {
	lista = null;
	return listar();
}

/** Nomes dos módulos instalados que a empresa da requisição tem liberados (licença, ver utils/modulos_cliente.js). */
async function licenciados() {
	const licenca = require('./modulos_cliente');
	const nomes = [];
	for (const m of listar()) {
		if (await licenca.licenciado(m.nome)) nomes.push(m.nome);
	}
	return nomes;
}

/** Rotas de cada módulo (endpoints.js): com JWT, ou só com o token da aplicação; sempre com a licença conferida. */
function montarRotas(app) {
	const modulos = listar();
	if (!modulos.length) return app;
	const verificarjwt = require('../middlewares/verificarjwt');
	const verificarTokenApi = require('../middlewares/verificar_token_api');
	const licenca = require('./modulos_cliente');
	for (const m of modulos) {
		const exigir = licenca.exigir(m.nome, m.rotulo);
		try {
			for (const [caminho, router] of Object.entries((typeof m.rotas === 'function' ? m.rotas() : m.rotas) || {})) {
				app.use(caminho, verificarjwt, exigir, router);
			}
			for (const [caminho, router] of Object.entries((typeof m.rotasSemJwt === 'function' ? m.rotasSemJwt() : m.rotasSemJwt) || {})) {
				app.use(caminho, verificarTokenApi, exigir, router);
			}
		} catch (erro) {
			console.error(`[Módulos] Rotas de ${m.nome} não montadas:`, erro && erro.message ? erro.message : erro);
		}
	}
	return app;
}

module.exports = { listar, porNome, recarregar, licenciados, montarRotas, pasta };
