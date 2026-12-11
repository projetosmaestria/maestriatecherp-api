var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var inventario = require("../../controllers/contabil/inventario");

/* GET inventários */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Lista os inventários (principal.inventarios) das empresas liberadas ao usuário, com o número (código, ou o ID no inventário com erro na geração), o período, o custo base, a situação (A aberto, E encerrado, X com erro), a quantidade de itens, o valor total (quantidade × custo digitado) e os itens negativos.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_inventario?situacao=A,E&filial=1</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número do inventário, data (dd/mm/aaaa, dentro do período ou de cadastro), nome da empresa ou situação por extenso.', example: 'Aberto' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa.', example: 1 } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A = aberto; E = encerrado; X = com erro na geração (vários separados por vírgula).', example: 'A,E' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Data final do inventário a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Data final do inventário até (AAAA-MM-DD).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contabil_inventario/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/contabil_inventario).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total (contagem do filtro avançado).' } */
    inventario.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado da listagem de inventários.` */
    inventario.filtros(req, res);
});

/* GET opções da tela (antes de /:id) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, os tipos de produto (0 a 11) e os marcados de início na geração (1, 7 e 8), o índice dos produtos indexados (parâmetro INDICE; 0 vale 1) e as casas decimais da quantidade e do valor unitário de cada empresa.` */
    inventario.opcoes(req, res);
});

/* GET preparação da geração (antes de /:id) */
router.get('/preparar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Antes de gerar: o inventário anterior da empresa, a data inicial (data final do anterior + 1 dia, ou a data final − 1 ano sem anterior), se a tela precisa pedir a data inicial e os bloqueios (inventário aberto ou com erro na empresa, data final igual ou anterior à do último).` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (liberada ao usuário).', example: 1 } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Data final pretendida (AAAA-MM-DD).' } */
    inventario.preparar(req, res);
});

/* GET balanços encerrados da empresa (antes de /:id) */
router.get('/balancos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Balanços encerrados (principal.balancos, SITUACAO E) dos setores da empresa, os 200 mais recentes, com o setor, a data de encerramento, o grupo, o subgrupo, a marca e quantos produtos foram contados, para gerar o inventário a partir deles. Exige 088.01 (Balanços > Consultar) e a empresa liberada ao usuário.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_inventario/balancos?filial=1</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (liberada ao usuário).', example: 1 } */
    inventario.listarBalancos(req, res);
});

/* GET preparação do inventário a partir de balanços (antes de /:id) */
router.get('/balancos/preparar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Confere os balanços escolhidos (encerrados, da mesma empresa, um por setor; 422 com a lista dos problemas) e devolve a empresa, os balanços, a data final sugerida e a máxima (o encerramento mais antigo, ou hoje), se a data informada é retroativa, o inventário anterior, a data inicial e os bloqueios da geração.` */
    /* #swagger.parameters['balancos'] = { in: 'query', type: 'string', description: 'Códigos dos balanços separados por vírgula.', example: '12,13' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Data final pretendida (AAAA-MM-DD).' } */
    inventario.prepararBalancos(req, res);
});

/* POST inventário a partir de balanços */
router.post('/balancos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Gera o inventário a partir de balanços encerrados (096.02 + 088.01), numa transação: quantidade que valeu no encerramento de cada balanço (recontagem quando há), na unidade base, somada por produto; com data final anterior ao encerramento, desfaz as notas fiscais do setor do balanço no período (retroativo); entram só os produtos com quantidade diferente de zero; custo do balanço, custo médio fiscal ou último custo fiscal, × multiplicador. 422 com a lista dos problemas, 409 com os bloqueios da geração (inventário aberto ou com erro, data final igual ou anterior à do último).<br><br>
        <b>Corpo</b>: <code>{ "balancos": [12, 13], "data_final": "2026-11-30", "data_cadastro": "2026-12-10", "data_inicial": "2025-12-01", "tipo_custo": "B", "multiplicador": 1 }</code> (data_inicial só sem inventário anterior; tipo_custo B, M ou U)` */
    inventario.criarDeBalancos(req, res);
});

/* GET resumo (prévia da listagem) */
router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `O inventário (pelo ID) com os totais, o inventário anterior da empresa e os 5 itens de maior valor, para a prévia da listagem. 404 se não existe ou a empresa não é liberada ao usuário.` */
    inventario.resumo(req, res);
});

/* GET itens */
router.get('/:id/itens', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Itens do inventário, paginados: produto, descrição, referência, unidade, NCM, grupo, subgrupo, quantidade, custo (o digitado na tela: custo gravado ÷ índice no produto indexado), custo gravado, custo médio e total (quantidade × custo gravado). Devolve também <code>total</code> (itens do filtro) e <code>valor_total</code>.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código do produto ou palavras da descrição, da referência ou do nº do fabricante.' } */
    /* #swagger.parameters['estoque'] = { in: 'query', type: 'string', description: 'todos | positivo | negativo | zerado.', example: 'negativo' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'descricao | codigo | quantidade | total (ou JSON [{campo, ordem}]).', example: 'descricao' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total e o valor.' } */
    inventario.itens(req, res);
});

/* GET livro de inventário */
router.get('/:id/livro', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Dados do livro de inventário (como o relatório do desktop): o inventário, a empresa (razão social, CNPJ, inscrição estadual, endereço, cidade/UF) e todos os itens com NCM, unidade, grupo, subgrupo, quantidade, custo e total.` */
    /* #swagger.parameters['estoque'] = { in: 'query', type: 'string', description: 'todos | positivo | negativo.', example: 'positivo' } */
    /* #swagger.parameters['separar_grupo'] = { in: 'query', type: 'string', description: 'S = ordena por grupo e subgrupo antes.', example: 'S' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'descricao | codigo.', example: 'descricao' } */
    inventario.livro(req, res);
});

/* GET inventário */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Inventário (pelo ID) com os totais: itens, valor total, negativos, zerados e diferenças do bloco K280 gravadas. 404 se não existe ou a empresa não é liberada ao usuário.` */
    inventario.read(req, res);
});

/* POST geração */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Gera o inventário da empresa, numa transação: quantidade de cada produto dos tipos marcados = inventário anterior + notas do período (CFOP do inventário), custo médio ou último custo (com frete, seguro e despesas das notas que referenciam a compra) × multiplicador; só produtos com quantidade diferente de zero. Corpo: <code>{ filial, data_cadastro?, data_final, data_inicial? (só sem inventário anterior), tipos: [1, 7, 8], tipo_custo: 'M' | 'U', multiplicador }</code>. Exige 096.02 (403); 422 com os problemas; 409 com inventário aberto ou com erro na empresa ou data final igual ou anterior à do último. Responde 201 com <code>{ id, codigo, itens, valor_total }</code>.` */
    inventario.create(req, res);
});

/* POST encerrar */
router.post('/:id/encerrar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Encerra o inventário aberto. Exige 096.06 (403); 422 se não está aberto; 409 com itens de quantidade negativa.` */
    inventario.encerrar(req, res);
});

/* POST reabrir */
router.post('/:id/reabrir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Reabre o inventário encerrado. Exige 096.07 (403); 422 se está aberto ou com erro na geração; 409 se outro inventário da empresa está aberto.` */
    inventario.reabrir(req, res);
});

/* POST corrigir custos */
router.post('/:id/corrigir_custos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Troca o custo médio e o custo digitado de todos os itens pelo último custo do produto (× índice no produto indexado), com 5 casas. Exige 096.08 (403); 422 se o inventário não está aberto. Devolve <code>{ itens }</code>.` */
    inventario.corrigirCustos(req, res);
});

/* POST zerar negativos */
router.post('/:id/zerar_negativos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Zera a quantidade dos itens negativos. Exige 096.09 (403); 422 se o inventário não está aberto. Devolve <code>{ itens }</code> (0 = não havia itens negativos).` */
    inventario.zerarNegativos(req, res);
});

/* POST diferenças do bloco K280 */
router.post('/:id/diferencas_k280', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Grava as diferenças de quantidade em relação ao inventário anterior da empresa (movimentos tipo I para o bloco K280 do SPED; produtos de matéria-prima, acabado e revenda), apagando as anteriores deste inventário. Exige 096.06 (403); 422 se não está encerrado ou não há inventário anterior. Apaga antes todos os movimentos de diferença deste inventário, inclusive os lançados em Correção inventário SPED do desktop (a contagem está em <code>diferencas_k280</code> do GET /:id, para a tela avisar). Devolve <code>{ gravadas, apagadas, anterior }</code>.` */
    inventario.diferencasK280(req, res);
});

/* PUT item */
router.put('/:id/itens/:produto', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Inclui ou altera o item do inventário aberto. Corpo: <code>{ quantidade (maior que zero), custo }</code> (no produto indexado, o custo digitado é gravado × índice; na inclusão, o custo médio é o último custo do produto). Exige 096.03 (403); 422 com quantidade zero ou negativa, fração em unidade não fracionável ou produto inexistente.` */
    inventario.gravarItem(req, res);
});

/* DELETE itens */
router.delete('/:id/itens/:produtos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Remove os itens (produtos separados por vírgula) do inventário aberto. Exige 096.03 (403).<br><br>
        <b>Exemplo</b>: <code>DELETE /contabil_inventario/7/itens/101,102</code>` */
    inventario.removerItens(req, res);
});

/* DELETE inventário(s) */
router.delete('/:ids', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui um ou vários inventários (IDs separados por vírgula) com os itens e as diferenças do bloco K280, tudo ou nada: 409 com os encerrados. Exige 096.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /contabil_inventario/3,4</code>` */
    inventario.delete(req, res);
});

module.exports = router;
