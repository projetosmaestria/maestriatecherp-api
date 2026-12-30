/*
 * Documentação da API (Swagger 2.0), gerada a partir das rotas montadas em endpoints.js.
 *
 *   npm run doc            regenera swagger_output.json (todos os endpoints, em /doc) e
 *                          swagger_integracao.json (só o que um token de integração pode chamar, em /doc/integracao)
 *   npm run doc:conferir   gera numa pasta temporária e compara com os arquivos do repositório: termina com erro
 *                          se faltar endpoint, sobrar endpoint que não existe mais ou mudar a descrição/permissão
 *                          (roda no pipeline). Corrija com npm run doc e inclua os dois JSON no commit.
 *
 * Toda alteração de rota (nova, removida, método, descrição) regenera a documentação na mesma entrega (CLAUDE.md).
 * Descreva a rota com os comentários do swagger-autogen dentro do handler, ex.:
 *     #swagger.tags = ['Financeiro - Cenários']  e  #swagger.description = 'O que faz, corpo, respostas'
 * Rota sem tag recebe a do módulo (pasta de routes/); a versão de integração lê utils/token_api_rotas.js.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const swaggerAutogen = require('swagger-autogen')();
const { permissaoDaRota } = require('./utils/token_api_rotas');

const ARQUIVO_COMPLETO = 'swagger_output.json';
const ARQUIVO_INTEGRACAO = 'swagger_integracao.json';

const AUTENTICACAO = `
<h3>Como entrar</h3>
<ul>
<li><b>MaestriaTech, aplicativo e MaestriaTech Separação</b>: <code>POST /auth</code> com usuário e senha (ou <code>POST /auth/xkey</code>) devolve o acesso (JWT), enviado em todas as chamadas no cabeçalho <b>x-access-token</b>.</li>
<li><b>Integrações</b> (sistemas externos): token de integração cadastrado em Parâmetros &gt; Parâmetros da API, trocado por um acesso de 1 hora em <code>POST /auth/integracao</code>. Guia completo em <a href="/doc/integracao">/doc/integracao</a> e na wiki: <a href="https://www.xkeysti.com.br/wiki/saxweb-api-para-integracoes/">MaestriaTech: API para integrações</a>.</li>
</ul>
<p>Quando a API atende várias empresas no mesmo endereço, a empresa vai no endereço (<code>/cnpj/&lt;CNPJ&gt;/rota</code>) ou no cabeçalho <b>x-empresa</b>; depois do login ela segue dentro do acesso.</p>
<p>Permissões: cada gravação confere a permissão do usuário (códigos de Cadastros &gt; Colaboradores &gt; Configurar Permissões) e responde 403 com o caminho para liberar; 409 quando o registro está em uso, 422 com a lista dos campos inválidos.</p>`;

const GUIA_INTEGRACAO = `
<p>Esta é a lista do que um <b>token de integração</b> pode chamar: as consultas (GET), inclusões (POST) e alterações (PUT) de todas as telas, desde que o usuário de integração tenha a permissão indicada em cada endpoint. A exclusão (DELETE) só existe onde aparece aqui. O que não está aqui (login de usuários, tokens da API, implantação e páginas públicas) responde 403 <code>rota_nao_liberada</code>. A lista completa da API (usada pelo MaestriaTech) está em <a href="/doc">/doc</a>.</p>
<h3>1. Criar o acesso</h3>
<ol>
<li>No MaestriaTech, em <b>Parâmetros &gt; Parâmetros da API</b>, clique em <b>Novo token</b>, deixe o tipo <b>Integração</b> e escolha ou crie o <b>usuário de integração</b> (um colaborador que não entra no sistema).</li>
<li>Dê ao usuário de integração as permissões do que a integração vai fazer (Cadastros &gt; Colaboradores &gt; Configurar Permissões) e as empresas em Liberação de filial. A permissão exigida por cada endpoint aparece na descrição dele abaixo.</li>
<li>Ao salvar, o token aparece <b>uma única vez</b>: copie e guarde. Opcional: validade, limite de chamadas por minuto (padrão 120) e IPs permitidos.</li>
</ol>
<p>Passo a passo com imagens: <a href="https://www.xkeysti.com.br/wiki/saxweb-parametros-da-api/">MaestriaTech: parâmetros da API</a>.</p>
<h3>2. Trocar o token pelo acesso de 1 hora</h3>
<pre>POST /auth/integracao
token-api-sax: &lt;token de integração&gt;
x-empresa: &lt;CNPJ, quando a API atende várias empresas&gt;

200 { "auth": true, "token": "&lt;acesso&gt;", "expira_em": 3600, "usuario": { "codigo": 12, "nome": "Loja virtual" } }</pre>
<h3>3. Chamar a API</h3>
<pre>GET /produto?search=parafuso
x-access-token: &lt;acesso&gt;</pre>
<p>Quando o acesso vencer a API responde 401 <code>sessao_expirada</code>: faça a troca de novo (não precisa de usuário e senha).</p>
<h3>Respostas de erro</h3>
<table>
<tr><th>Resposta</th><th>O que significa</th></tr>
<tr><td>401 <code>troca_obrigatoria</code></td><td>O token foi enviado direto na chamada e não é mais aceito assim: troque pelo acesso de 1 hora.</td></tr>
<tr><td>401 <code>token_vencido</code></td><td>Passou a validade do token.</td></tr>
<tr><td>401 <code>sessao_expirada</code></td><td>O acesso de 1 hora venceu: troque de novo.</td></tr>
<tr><td>403 <code>ip_nao_permitido</code></td><td>A chamada veio de um endereço fora da lista de IPs do token.</td></tr>
<tr><td>403 <code>rota_nao_liberada</code></td><td>O endpoint não está liberado para tokens de integração.</td></tr>
<tr><td>403 <code>sem_permissao</code></td><td>O usuário de integração não tem a permissão (a resposta traz o código, ex.: 002.01; quando o endpoint aceita mais de uma, a mensagem lista todas).</td></tr>
<tr><td>403 <code>empresa_nao_liberada</code></td><td>A empresa informada no orçamento ou na ordem de serviço não está na Liberação de filial do usuário de integração.</td></tr>
<tr><td>409</td><td>O registro está em uso por outro cadastro ou movimento.</td></tr>
<tr><td>422</td><td>Campos inválidos (a resposta lista todos).</td></tr>
<tr><td>429 <code>limite_requisicoes</code></td><td>Passou do limite por minuto; o cabeçalho Retry-After diz em quantos segundos tentar de novo.</td></tr>
</table>
<p>O token antigo enviado direto em cada chamada (<b>token-api-sax</b> sem a troca) só vale até a data "Aceitar o token direto até" do cadastro do token.</p>`;

/** Tag de cada módulo (pasta de routes/), para as rotas que não declaram #swagger.tags. */
const TAG_MODULO = {
	auth: 'Autenticação', index: 'Geral', pedido: 'Vendas', auxiliares: 'Auxiliares', compra: 'Compra',
	contabil: 'Contábil', crm: 'CRM', editora: 'Editora', enderecamento: 'Endereçamento', financeiro: 'Financeiro', fiscal: 'Fiscal',
	geral: 'Geral', imobiliaria: 'Imobiliária', integracao: 'Integração', parametro: 'Parâmetro', ppcp: 'PPCP',
	upload: 'Upload', vendas: 'Vendas', zxing: 'Zxing',
};

const METODOS = ['get', 'post', 'put', 'patch', 'delete'];
const ACAO = { get: 'Consultar', post: 'Incluir', put: 'Alterar', patch: 'Alterar', delete: 'Excluir' };

const baseDoc = (titulo, descricao) => ({
	swagger: '2.0',
	info: { version: '3.0.0', title: titulo, description: descricao },
	basePath: '/',
	schemes: ['https', 'http'],
	consumes: ['application/json'],
	produces: ['application/json'],
	securityDefinitions: {
		apiKeyAuth: { type: 'apiKey', in: 'header', name: 'x-access-token', description: 'Acesso (JWT) devolvido pelo login' },
		tokenApiSax: { type: 'apiKey', in: 'header', name: 'token-api-sax', description: 'Token de integração (só no POST /auth/integracao)' },
		basicAuth: { type: 'basic', description: 'Usuário e senha (Basic Auth) de Parâmetros > Parâmetros da API (só na pronta entrega da Demander)' },
	},
	security: [{ apiKeyAuth: [] }],
});

/** Prefixo montado em endpoints.js → módulo (pasta de routes/ ou nome do arquivo na raiz). */
function modulosDasRotas() {
	const texto = fs.readFileSync(path.join(__dirname, 'endpoints.js'), 'utf8');
	const re = /app\.use\(\s*['"]([^'"]+)['"]\s*,\s*require\(\s*['"]\.\/routes\/([^'"/]+)/g;
	const lista = [];
	let m;
	while ((m = re.exec(texto))) lista.push({ prefixo: m[1].replace(/\/$/, ''), modulo: m[2].replace(/\.js$/, '') });
	return lista.sort((a, b) => b.prefixo.length - a.prefixo.length);
}

/** Caminho do swagger (/cliente/{id}) casa com o prefixo (/cliente)? */
const casa = (caminho, prefixo) => {
	const c = caminho.replace(/\/$/, '') || '/';
	return prefixo === '/' ? c === '/' : (c === prefixo || c.startsWith(prefixo + '/'));
};

function organizarCompleto(doc) {
	const modulos = modulosDasRotas();
	const usadas = new Set();
	for (const [caminho, ops] of Object.entries(doc.paths)) {
		const publico = caminho === '/' || casa(caminho, '/auth');
		for (const metodo of Object.keys(ops)) {
			const op = ops[metodo];
			if (!op || typeof op !== 'object') continue;
			if (casa(caminho, '/auth')) op.tags = ['Autenticação'];
			if (!op.tags || !op.tags.length) {
				const mod = modulos.find((r) => casa(caminho, r.prefixo));
				op.tags = [TAG_MODULO[mod && mod.modulo] || 'Outros'];
			}
			if (publico) op.security = [];
			op.tags.forEach((t) => usadas.add(t));
		}
	}
	doc.tags = [...usadas].sort((a, b) => a.localeCompare(b, 'pt-BR')).map((name) => ({ name }));
	return doc;
}

const textoPermissao = ({ codigos, naRota }) => {
	if (naRota) return 'a da tela, conferida na própria rota (sem ela, a resposta 403 diz qual é)';
	if (!codigos.length) return 'livre (basta o token válido)';
	if (codigos.length === 1) return `<b>${codigos[0]}</b>`;
	return `uma destas: <b>${codigos.join('</b>, <b>')}</b> (a rota confere a exata da ação; sem ela, a resposta 403 diz qual é)`;
};

function documentoIntegracao(completo) {
	const doc = baseDoc('MaestriaTech - API para integrações', GUIA_INTEGRACAO.trim());
	doc.paths = {};
	const usadas = new Set();
	for (const [caminho, ops] of Object.entries(completo.paths)) {
		if (caminho === '/auth/integracao' || caminho === '/auth/integracao/') {
			const op = JSON.parse(JSON.stringify(ops.post));
			op.tags = ['Autenticação'];
			op.summary = 'Trocar o token de integração pelo acesso de 1 hora';
			op.security = [{ tokenApiSax: [] }];
			doc.paths[caminho] = { post: op };
			usadas.add('Autenticação');
			continue;
		}
		if (caminho === '/integracao/demander/pronta-entrega' && ops.post) {
			// Pedido enviado pela Demander: Basic auth do parâmetro da API (não usa o token de integração)
			const op = JSON.parse(JSON.stringify(ops.post));
			op.tags = ['Demander (pronta entrega)'];
			op.summary = 'Receber um pedido da Demander (pronta entrega)';
			op.security = [{ basicAuth: [] }];
			doc.paths[caminho] = { post: op };
			usadas.add('Demander (pronta entrega)');
			continue;
		}
		for (const metodo of METODOS) {
			const original = ops[metodo];
			const rota = original && permissaoDaRota(metodo, caminho.replace(/\{[^}]+\}/g, '1'));
			if (!rota || !rota.permitido) continue;
			const op = JSON.parse(JSON.stringify(original));
			op.tags = [rota.recurso];
			op.summary = op.summary || `${ACAO[metodo]} - ${rota.recurso}`;
			const permissao = `Permissão do usuário de integração: ${textoPermissao(rota)}.`;
			op.description = op.description ? `${op.description}<br><br>${permissao}` : permissao;
			op.security = [{ apiKeyAuth: [] }];
			(doc.paths[caminho] = doc.paths[caminho] || {})[metodo] = op;
			usadas.add(rota.recurso);
		}
	}
	doc.tags = [...usadas].sort((a, b) => (a === 'Autenticação' ? -1 : b === 'Autenticação' ? 1 : a.localeCompare(b, 'pt-BR')))
		.map((name) => ({ name }));
	return doc;
}

const gravar = (arquivo, doc) => fs.writeFileSync(arquivo, JSON.stringify(doc, null, 2) + '\n');

async function gerar(pasta) {
	const completo = path.join(pasta, ARQUIVO_COMPLETO);
	const resultado = await swaggerAutogen(completo, ['./endpoints.js'],
		baseDoc('MaestriaTech - API', `API REST do MaestriaTech (todos os endpoints).${AUTENTICACAO}`));
	if (!resultado || !resultado.success) throw new Error('swagger-autogen não conseguiu gerar a documentação');
	const doc = organizarCompleto(JSON.parse(fs.readFileSync(completo, 'utf8')));
	gravar(completo, doc);
	gravar(path.join(pasta, ARQUIVO_INTEGRACAO), documentoIntegracao(doc));
	return doc;
}

/** "MÉTODO caminho" → texto que importa da operação (tags, descrição, parâmetros). */
function resumo(arquivo) {
	const doc = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
	const mapa = new Map();
	for (const [caminho, ops] of Object.entries(doc.paths || {})) {
		for (const metodo of METODOS) {
			if (ops[metodo]) mapa.set(`${metodo.toUpperCase()} ${caminho}`, JSON.stringify([ops[metodo].tags, ops[metodo].description, ops[metodo].parameters]));
		}
	}
	return mapa;
}

function comparar(nome, atual, novo) {
	if (!fs.existsSync(atual)) return [`${nome}: arquivo não existe no repositório`];
	const a = resumo(atual);
	const b = resumo(novo);
	const problemas = [];
	for (const chave of b.keys()) if (!a.has(chave)) problemas.push(`${nome}: falta ${chave}`);
	for (const chave of a.keys()) if (!b.has(chave)) problemas.push(`${nome}: não existe mais ${chave}`);
	for (const [chave, valor] of b) if (a.has(chave) && a.get(chave) !== valor) problemas.push(`${nome}: mudou ${chave}`);
	return problemas;
}

(async () => {
	const conferir = process.argv.includes('--conferir');
	const pasta = conferir ? fs.mkdtempSync(path.join(os.tmpdir(), 'doc-api-')) : __dirname;
	const doc = await gerar(pasta);
	const total = Object.values(doc.paths).reduce((n, ops) => n + METODOS.filter((m) => ops[m]).length, 0);
	if (!conferir) {
		console.log(`Documentação gerada: ${total} endpoints em ${ARQUIVO_COMPLETO} e a versão de integração em ${ARQUIVO_INTEGRACAO}.`);
		process.exit(0);
	}
	const problemas = [
		...comparar(ARQUIVO_COMPLETO, path.join(__dirname, ARQUIVO_COMPLETO), path.join(pasta, ARQUIVO_COMPLETO)),
		...comparar(ARQUIVO_INTEGRACAO, path.join(__dirname, ARQUIVO_INTEGRACAO), path.join(pasta, ARQUIVO_INTEGRACAO)),
	];
	fs.rmSync(pasta, { recursive: true, force: true });
	if (problemas.length) {
		console.error(`A documentação da API está desatualizada (${problemas.length} diferença(s)). Rode "npm run doc" e inclua os JSON no commit:`);
		problemas.slice(0, 50).forEach((p) => console.error(`  - ${p}`));
		if (problemas.length > 50) console.error(`  ... e mais ${problemas.length - 50}`);
		process.exit(1);
	}
	console.log(`Documentação da API em dia (${total} endpoints).`);
	process.exit(0);
})().catch((erro) => {
	console.error(erro);
	process.exit(1);
});
