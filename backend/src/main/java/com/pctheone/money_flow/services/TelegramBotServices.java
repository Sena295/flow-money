package com.pctheone.money_flow.services;

import com.pctheone.money_flow.dto.*;
import com.pctheone.money_flow.enums.OperationTypeEnum;
import com.pctheone.money_flow.exceptions.CategoryNotFoundException;
import com.pctheone.money_flow.utils.MoneyFormat;
import com.pctheone.money_flow.repositories.OwnerRepository;
import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Service;
import org.telegram.telegrambots.meta.api.methods.send.SendMessage;
import org.telegram.telegrambots.meta.api.objects.Update;
import org.telegram.telegrambots.meta.api.objects.Voice;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Arrays;
import java.util.ArrayList;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.List;

@Service
public class TelegramBotServices {

    private static final Logger log = LoggerFactory.getLogger(TelegramBotServices.class);

    @Value("${telegram.url}")
    private String telegramUrl;

    @Value("${telegram.bot-token}")
    private String telegramBotToken;

    @Value("${telegram.timeout}")
    private int telegramTimeout;

    @Value("classpath:prompts/voice-parser.txt")
    private Resource voiceParserPrompt;

    private HttpClient httpClient;

    @PostConstruct
    private void init() {
        httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(telegramTimeout))
                .build();
    }

    @Autowired
    TransactionsService transactionsService;

    @Autowired
    CategoryService categoryService;

    @Autowired
    AccountService accountService;

    @Autowired
    OwnerRepository ownerRepository;

    @Autowired
    GeminiService gemini;

    @Autowired
    FinanceAssistantService assistant;

    @Autowired
    ReceiptService receipts;

    @Autowired
    @org.springframework.context.annotation.Lazy
    AdvisorService advisor;

    private final Map<String, PendingTransaction> pendingTransactions = new ConcurrentHashMap<>();

    private record PendingTransaction(OperationTypeEnum operation, String category, String description, String amount, LocalDate date) {}

    /** Só o chat vinculado ao dono usa o bot; antes do vínculo, apenas /start (que cria o vínculo). */
    private boolean isAllowedChat(Long chatId, String text) {
        Long linked = ownerRepository.findById(1)
                .map(com.pctheone.money_flow.entities.OwnerEntity::getTelegramChatId).orElse(null);
        if (linked == null) return text != null && text.trim().equals("/start");
        return linked.equals(chatId);
    }

    public void telegramRouter(Update update){
        Long incomingChat = update.hasCallbackQuery() && update.getCallbackQuery().getMessage() != null
                ? update.getCallbackQuery().getMessage().getChatId()
                : update.hasMessage() ? update.getMessage().getChatId() : null;
        String incomingText = update.hasMessage() ? update.getMessage().getText() : null;
        if (incomingChat != null && !isAllowedChat(incomingChat, incomingText)) {
            log.warn("Mensagem ignorada: chat não vinculado ao dono.");
            return;
        }
        if (update.hasCallbackQuery()) {
            handleAccountChoice(update);
            return;
        }

        if (update.hasMessage() && update.getMessage().getPhoto() != null && !update.getMessage().getPhoto().isEmpty()) {
            photoCommand(update);
            return;
        }

        if (update.hasMessage() && update.getMessage().getVoice() != null) {

            audioCommand(update);
            return;
        }


        if (!update.hasMessage() || (update.getMessage().getText() == null && update.getMessage().getAudio() == null)) {
            log.info("No message in update.");
            return;
        }

        String message = update.getMessage().getText();

        List<String> command = Arrays.asList(message.trim().split("\\s+"));
        if ("/start".equals(command.getFirst())){
            log.info("Telegram bot starting.");
            // The current bot is single-owner. Link the Telegram chat on first use
            // so account recovery can deliver a one-time code to this chat.
            ownerRepository.findById(1).ifPresent(owner -> {
                owner.setTelegramChatId(update.getMessage().getChatId());
                ownerRepository.save(owner);
            });
            sendReply(update.getMessage().getChatId(), "Flux\n\n" +
                    "COMO USAR\n" +
                    "Digite um comando e toque em Enviar. Pode usar espaços normais.\n\n" +
                    "REGISTRAR GASTO\n" +
                    "/gasto CATEGORIA DESCRICAO VALOR\n" +
                    "Exemplo: /gasto Alimentacao Restaurante 50,75\n" +
                    "Depois, escolha a conta nos botões.\n\n" +
                    "DATA PASSADA\n" +
                    "Coloque a data no final: /gasto Alimentacao Restaurante 50,75 30/09/2026\n\n" +
                    "REGISTRAR ENTRADA\n" +
                    "/entrada CATEGORIA DESCRICAO VALOR\n" +
                    "Exemplo: /entrada Salario Pagamento 3500\n\n" +
                    "USAR A CONTA PELO NOME\n" +
                    "/gasto CONTA CATEGORIA DESCRICAO VALOR\n" +
                    "Exemplo: /gasto VR Restaurante 50,75\n" +
                    "/entrada CONTA CATEGORIA DESCRICAO VALOR\n" +
                    "Exemplo: /entrada Nubank Salario 3500\n" +
                    "Entrada passada: /entrada Nubank Salario Pagamento 3500 30/09/2026\n\n" +
                    "CONTAS E CATEGORIAS\n" +
                    "/contas  (lista suas contas)\n" +
                    "/categorias  (lista categorias)\n" +
                    "/add CONTA SALDO\n" +
                    "Exemplo: /add Nubank 750\n" +
                    "/add-categoria NOME\n" +
                    "Exemplo: /add-categoria Academia\n\n" +
                    "IA\n" +
                    "/hoje  (quanto gastar hoje no VR, alertas e dica)\n" +
                    "/ia PERGUNTA  (converse com a IA)\n" +
                    "Mande também um áudio para registrar gasto ou entrada.\n\n" +
                    "CONSULTAS E REMOCAO\n" +
                    "/transacoes  (ultimos 7 dias)\n" +
                    "/remover  (escolha a conta e confirme)\n" +
                    "/remover transacao  (escolha uma transacao)\n" +
                    "/remover conta NOME\n" +
                    "Exemplo: /remover conta Nubank\n" +
                    "/deletar-transacao ID\n" +
                    "Exemplo: /deletar-transacao 12\n\n" +
                    "Dica: valores podem ser escritos como 50,75 ou 50.75.\n" +
                    "Use /contas e /categorias para conferir os nomes antes de registrar.");
            return;
        }


        try {
        switch (command.getFirst()){
            case "/hoje":{
                sendReply(update.getMessage().getChatId(), advisor.briefing());
                break;
            }
            case "/ia":{
                String question = message.trim().substring(3).trim();
                if (question.isEmpty()) {
                    sendReply(update.getMessage().getChatId(), "Pergunte algo. Exemplo: /ia quanto gastei com mercado este mês?");
                } else if (!gemini.isConfigured()) {
                    sendReply(update.getMessage().getChatId(), "IA não configurada: falta GEMINI_API_KEY no .env.");
                } else {
                    try {
                        sendReply(update.getMessage().getChatId(), assistant.ask(question));
                    } catch (IllegalStateException e) {
                        sendReply(update.getMessage().getChatId(), "Não consegui falar com a IA agora. Tente de novo.");
                    }
                }
                break;
            }
            case "/gasto":{
                if (isCommandToShort(command, 4, update))
                    break;
                Integer namedAccountId = findAccountId(command.get(1));
                LocalDate expenseDate = parseOptionalDate(command);
                int amountIndex = expenseDate == null ? command.size() - 1 : command.size() - 2;
                if (namedAccountId != null && command.size() >= 4) {
                    String amount = command.get(amountIndex);
                    String category = command.get(2);
                    String description = String.join(" ", command.subList(3, amountIndex));
                    TransactionRegistrationResultDTO expense = transactionsService.registerExpense(1, category, namedAccountId, amount, description, expenseDate == null ? LocalDate.now() : expenseDate);
                    sendReply(update.getMessage().getChatId(), "Gasto registrado. Saldo: " + expense.getNewBalance());
                    break;
                }
                String amount = command.get(amountIndex);
                String description = String.join(" ", command.subList(2, amountIndex));
                askForAccount(update, OperationTypeEnum.EXPENSE, command.get(1), description, amount, expenseDate);
                break;
            }
            case "/entrada":{
                if (isCommandToShort(command, 4, update))
                    break;
                Integer namedIncomeAccountId = findAccountId(command.get(1));
                LocalDate incomeDate = parseOptionalDate(command);
                int amountIndex = incomeDate == null ? command.size() - 1 : command.size() - 2;
                if (namedIncomeAccountId != null && command.size() >= 4) {
                    String amount = command.get(amountIndex);
                    String category = command.get(2);
                    String description = String.join(" ", command.subList(3, amountIndex));
                    TransactionRegistrationResultDTO income = transactionsService.registerIncome(1, category, namedIncomeAccountId, amount, description, incomeDate == null ? LocalDate.now() : incomeDate);
                    sendReply(update.getMessage().getChatId(), "Entrada registrada. Saldo: " + income.getNewBalance());
                    break;
                }
                String amount = command.get(amountIndex);
                String description = String.join(" ", command.subList(2, amountIndex));
                askForAccount(update, OperationTypeEnum.INCOME, command.get(1), description, amount, incomeDate);
                break;
            }
            case "/categorias":{
                if (isCommandToShort(command, 1, update))
                    break;
                log.info("Categories requested.");
                List<CategoryDTO> categoryDTOList = categoryService.listAllCategories();
                log.info("Categories in database:  {}", categoryDTOList.size());
                StringBuilder telegramMessage = new StringBuilder("📈 Your categories:\n");
                for (CategoryDTO categoryDTO : categoryDTOList){
                    telegramMessage
                            .append("ID: ")
                            .append(categoryDTO.getCategoryId())
                            .append(" - ")
                            .append(categoryDTO.getCategoryDescription())
                            .append("\n");
                }
                sendReply(update.getMessage().getChatId(), telegramMessage.toString());
                break;
            }
            case "/add-categoria":
            case "/add_categoria":{
                if (isCommandToShort(command, 2, update))
                    break;
                log.info("Add category requested.");
                String telegramMessage = categoryService.addCategory(command.get(1));
                sendReply(update.getMessage().getChatId(), telegramMessage);
                break;
            }
            case "/add":
            case "/add-conta":
            case "/add_conta":{
                if (isCommandToShort(command, 3, update))
                    break;
                log.info("Add account requested.");
                String telegramMessage = accountService.addAccount(command.get(1), new BigDecimal(MoneyFormat.format(command.get(2))), 1);
                sendReply(update.getMessage().getChatId(), telegramMessage);
                break;
            }
            case "/contas":{
                if (isCommandToShort(command, 1, update))
                    break;
                log.info("Accounts requested.");
                List<AccountDTO> accountDTOList = accountService.listAllAccounts();
                log.info("Accounts in database:  {}", accountDTOList.size());
                StringBuilder telegramMessage = new StringBuilder("🏦 Your accounts:\n");
                for (AccountDTO accountDTO : accountDTOList){
                    telegramMessage
                            .append("ID: ")
                            .append(accountDTO.getAccountId())
                            .append(" - ")
                            .append(accountDTO.getDescription())
                            .append(" | ")
                            .append(accountDTO.getAmount())
                            .append("\n");
                }
                sendReply(update.getMessage().getChatId(), telegramMessage.toString());
                break;
            }
            case "/transacoes":{
                if (isCommandToShort(command, 1, update))
                    break;
                log.info("Transactions requested.");
                List<TransactionDTO> transactionDTOS = transactionsService.listAllTransactions(LocalDate.now().minusDays(7), LocalDate.now(), null).reversed();
                log.info("Last transactions:  {}", transactionDTOS.size());
                StringBuilder telegramMessage = new StringBuilder("⚡️Last transactions:\n");

                for (TransactionDTO transactionDTO : transactionDTOS){
                    telegramMessage.append("ID: ")
                            .append(transactionDTO.getId())
                            .append(" - ")
                            .append(transactionDTO.getDescription())
                            .append(" - ")
                            .append(transactionDTO.getAmount())
                            .append("\n");
                }
                sendReply(update.getMessage().getChatId(), telegramMessage.toString());
                break;
            }
            case "/deletar-transacao":
            case "/deletar_transacao":{
                if (isCommandToShort(command, 2, update))
                    break;
                log.info("Transaction deletion requested");
                String response = transactionsService.deleteTransaction(Integer.valueOf(command.get(1)));
                sendReply(update.getMessage().getChatId(), response);
                break;
            }
            case "/deletar-conta":
            case "/deletar_conta":{
                if (isCommandToShort(command, 2, update))
                    break;
                log.info("Account deletion requested");
                Integer accountId = findAccountId(command.get(1));
                String response = accountId == null
                        ? "Conta não encontrada: " + command.get(1)
                        : accountService.deleteAccount(accountId);
                sendReply(update.getMessage().getChatId(), response);
                break;
            }
            case "/remover":{
                if (command.size() == 1) {
                    askForAccountRemoval(update);
                    break;
                }
                if (command.size() == 2 && ("transacao".equalsIgnoreCase(command.get(1)) || "transações".equalsIgnoreCase(command.get(1)) || "transacoes".equalsIgnoreCase(command.get(1)))) {
                    askForTransactionRemoval(update);
                    break;
                }
                if (command.size() == 2 && "conta".equalsIgnoreCase(command.get(1))) {
                    askForAccountRemoval(update);
                    break;
                }
                if (command.size() < 3 || !"conta".equalsIgnoreCase(command.get(1))) {
                    sendReply(update.getMessage().getChatId(), "Use /remover para escolher uma conta.");
                    break;
                }
                Integer accountId = findAccountId(command.get(2));
                if (accountId == null) {
                    try { accountId = Integer.valueOf(command.get(2)); }
                    catch (NumberFormatException ignored) { sendReply(update.getMessage().getChatId(), "Conta não encontrada."); break; }
                }
                askRemovalConfirmation(update.getMessage().getChatId(), accountId, command.get(2));
                break;
            }
            default:
                if (!message.startsWith("/")) askAi(update, message);
                break;

        }
        } catch (CategoryNotFoundException ex) {
            log.warn("Telegram category not found for command: {}", message);
            sendReply(update.getMessage().getChatId(), "Categoria não encontrada. Use /categorias ou cadastre com /add-categoria NOME.");
        } catch (Exception ex) {
            log.error("Telegram command failed: {}", message, ex);
            sendReply(update.getMessage().getChatId(), "Não consegui registrar. Verifique a categoria, o ID da conta e o valor. Use /categorias e /contas para consultar.");
        }
    }

    /** Texto livre: conversa com a IA (que também consulta e, se pedido, registra lançamentos). */
    private void askAi(Update update, String text) {
        Long chat = update.getMessage().getChatId();
        if (!gemini.isConfigured()) {
            sendReply(chat, "Use os comandos (/start mostra todos). Para conversar comigo em texto livre, falta a GEMINI_API_KEY.");
            return;
        }
        try {
            sendReply(chat, assistant.chat("telegram", text));
        } catch (IllegalStateException e) {
            sendReply(chat, e.getMessage() != null ? e.getMessage() : "Não consegui falar com a IA agora. Tente de novo.");
        }
    }

    private byte[] downloadTelegramFile(String fileId) throws IOException, InterruptedException {
        String base = telegramUrl + telegramBotToken;
        HttpRequest meta = HttpRequest.newBuilder().uri(URI.create(base + "/getFile?file_id=" + fileId)).build();
        JsonNode node = new ObjectMapper().readTree(httpClient.send(meta, HttpResponse.BodyHandlers.ofString()).body());
        String filePath = node.get("result").get("file_path").asString();
        HttpRequest file = HttpRequest.newBuilder().uri(URI.create("https://api.telegram.org/file/bot" + telegramBotToken + "/" + filePath)).build();
        return httpClient.send(file, HttpResponse.BodyHandlers.ofByteArray()).body();
    }

    /** Foto de comprovante: lê com a IA e segue o mesmo fluxo do /gasto (pergunta a conta pelos botões). */
    public void photoCommand(Update update) {
        Long chat = update.getMessage().getChatId();
        if (!gemini.isConfigured()) {
            sendReply(chat, "Para ler comprovantes falta a GEMINI_API_KEY.");
            return;
        }
        try {
            var photos = update.getMessage().getPhoto();
            var best = photos.get(photos.size() - 1);
            Map<String, Object> r = receipts.extract(downloadTelegramFile(best.getFileId()), "image/jpeg");
            if (r.containsKey("erro")) {
                sendReply(chat, String.valueOf(r.get("erro")));
                return;
            }
            String amount = String.format(java.util.Locale.forLanguageTag("pt-BR"), "%.2f", ((Number) r.get("valor")).doubleValue());
            String description = String.valueOf(r.get("estabelecimento")).isBlank() ? "Comprovante" : String.valueOf(r.get("estabelecimento"));
            String category = String.valueOf(r.get("categoria")).isBlank() ? "Outros" : String.valueOf(r.get("categoria"));
            LocalDate date = r.get("data") == null ? LocalDate.now() : LocalDate.parse(String.valueOf(r.get("data")));
            OperationTypeEnum op = "INCOME".equals(r.get("tipo")) ? OperationTypeEnum.INCOME : OperationTypeEnum.EXPENSE;
            sendReply(chat, "Li o comprovante: " + description + ", R$ " + amount + ", " + category + ", " + date + ".");
            askForAccount(update, op, category, description, amount, date);
        } catch (Exception e) {
            log.error("Falha ao ler comprovante", e);
            sendReply(chat, "Não consegui ler essa foto. Tente de novo com mais nitidez.");
        }
    }

    public void audioCommand(Update update){
        log.info("Voice message received from chatId: {}", update.getMessage().getChatId());
        Voice voiceAudio = update.getMessage().getVoice();
        String fileId = voiceAudio.getFileId();
        ObjectMapper objectMapper = new ObjectMapper();


        String telegramRequestUrl = telegramUrl + telegramBotToken;
        try{
            log.info("Requesting file metadata from Telegram API, fileId: {}", fileId);
            HttpRequest getFileRequest = HttpRequest.newBuilder()
                    .uri(URI.create(telegramRequestUrl + "/getFile" + "?file_id=" + fileId))
                    .header("Content-Type", "application/json")
                    .build();

            HttpResponse<String> getFileResponse = httpClient.send(getFileRequest, HttpResponse.BodyHandlers.ofString());

            JsonNode node = objectMapper.readTree(getFileResponse.body());

            String filePath = node.get("result").get("file_path").asString();
            log.info("File metadata retrieved, filePath: {}", filePath);

            HttpRequest downloadFileRequest = HttpRequest.newBuilder()
                    .uri(URI.create("https://api.telegram.org/file/bot" + telegramBotToken + "/" + filePath))
                    .build();

            HttpResponse<byte[]> downloadFileResponse = httpClient.send(downloadFileRequest, HttpResponse.BodyHandlers.ofByteArray());
            log.info("Voice file downloaded, size: {} bytes", downloadFileResponse.body().length);

            Path tempFile = Files.createTempFile("voice_", ".ogg");

            Files.write(tempFile, downloadFileResponse.body());

            if (!gemini.isConfigured()) {
                this.sendReply(update.getMessage().getChatId(), "IA não configurada: falta GEMINI_API_KEY no .env.");
                return;
            }
            String template = new String(voiceParserPrompt.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
            String prompt = String.format(template, this.listCategories(), this.listAccounts())
                    + "\n\nA mensagem do usuário é o ÁUDIO anexado: entenda a fala e responda apenas com o JSON.";

            log.info("Sending audio to Gemini");
            String parsed = gemini.generateFromAudio(prompt, downloadFileResponse.body(), "audio/ogg");
            Files.deleteIfExists(tempFile);

            proccessTranscriptedMessage(parsed, update);



        } catch (Exception e){
            log.error("Failed to process voice message: {}", e.getMessage(), e);
            this.sendReply(update.getMessage().getChatId(), "Não consegui processar o áudio. Tente de novo.");
        }
    }

    private void proccessTranscriptedMessage(String rawResponse, Update update){
        String response = rawResponse.replaceAll("(?s)^```(?:json)?\\s*|\\s*```$", "").trim();

        log.info("GPT parser response: {}", response);

        ObjectMapper objectMapper = new ObjectMapper();
        if (response.contains("repetir")) {
            log.info("GPT returned error response, notifying user");
            this.sendReply(update.getMessage().getChatId(), "🚨 Voice command not recognized, send again.");
            return;
        } else if (response.contains("categoria")){
            log.info("No category found, notifying user");
            this.sendReply(update.getMessage().getChatId(), "🚨 Category not found, try with valid category");
            return;
        }

        OpenAITransactionDTO transactionDTO = objectMapper.readValue(response, OpenAITransactionDTO.class);
        log.info("Parsed transaction - operation: {}, category: {}, description: {}, amount: {}, accountId: {}",
                transactionDTO.getOperationType(), transactionDTO.getCategory(), transactionDTO.getDescription(),
                transactionDTO.getAmount(), transactionDTO.getAccountId());

        if (OperationTypeEnum.EXPENSE.equals(transactionDTO.getOperationType())) {
            transactionsService.registerExpense(1, transactionDTO.getCategory(), transactionDTO.getAccountId(), transactionDTO.getAmount(), transactionDTO.getDescription());
            log.info("Voice expense registered successfully");
            this.sendReply(update.getMessage().getChatId(), "✅ Voice expense saved successfully!");
        } else if (OperationTypeEnum.INCOME.equals(transactionDTO.getOperationType())) {
            transactionsService.registerIncome(1, transactionDTO.getCategory(), transactionDTO.getAccountId(), transactionDTO.getAmount(), transactionDTO.getDescription());
            log.info("Voice income registered successfully");
            this.sendReply(update.getMessage().getChatId(), "✅ Voice income saved successfully!");
        } 
    }

    private void askForAccount(Update update, OperationTypeEnum operation, String category, String description, String amount) {
        askForAccount(update, operation, category, description, amount, LocalDate.now());
    }

    private void askForAccount(Update update, OperationTypeEnum operation, String category, String description, String amount, LocalDate date) {
        List<AccountDTO> accounts = accountService.listAllAccounts();
        if (accounts.isEmpty()) {
            sendReply(update.getMessage().getChatId(), "Nenhuma conta cadastrada. Use /add-conta nome saldo.");
            return;
        }
        String key = UUID.randomUUID().toString().substring(0, 8);
        pendingTransactions.put(key, new PendingTransaction(operation, category, description, amount,
                date == null ? LocalDate.now() : date));
        List<List<Map<String, String>>> rows = new ArrayList<>();
        for (AccountDTO account : accounts) {
            rows.add(List.of(Map.of(
                    "text", account.getDescription() + " (" + account.getAmount() + ")",
                    "callback_data", "tx:" + key + ":" + account.getAccountId())));
        }
        sendReplyWithKeyboard(update.getMessage().getChatId(), "Escolha a conta:", Map.of("inline_keyboard", rows));
    }

    private Integer findAccountId(String description) {
        return accountService.listAllAccounts().stream()
                .filter(account -> account.getDescription().equalsIgnoreCase(description))
                .map(AccountDTO::getAccountId)
                .findFirst()
                .orElse(null);
    }

    private LocalDate parseOptionalDate(List<String> command) {
        if (command.size() < 2) return null;
        String value = command.getLast();
        for (DateTimeFormatter formatter : List.of(DateTimeFormatter.ofPattern("dd/MM/uuuu"), DateTimeFormatter.ISO_LOCAL_DATE)) {
            try {
                return LocalDate.parse(value, formatter);
            } catch (DateTimeParseException ignored) {
                // Try the next supported format.
            }
        }
        return null;
    }

    private void handleAccountChoice(Update update) {
        handleCallback(
                update.getCallbackQuery().getId(),
                update.getCallbackQuery().getData(),
                update.getCallbackQuery().getMessage().getChatId());
    }

    public void handleCallback(String callbackId, String data, Long chatId) {
        if (!isAllowedChat(chatId, null)) {
            log.warn("Callback ignorado: chat não vinculado ao dono.");
            return;
        }
        log.info("Telegram account choice received: callback={}", data);
        if (data == null) return;
        if (data.startsWith("rm:")) {
            Integer accountId = Integer.valueOf(data.substring(3));
            AccountDTO account = accountService.listAllAccounts().stream()
                    .filter(item -> item.getAccountId().equals(accountId)).findFirst().orElse(null);
            if (account == null) {
                answerCallback(callbackId, "Conta não encontrada");
                return;
            }
            answerCallback(callbackId, "Conta selecionada");
            askRemovalConfirmation(chatId, accountId, account.getDescription());
            return;
        }
        if (data.startsWith("rmconfirm:")) {
            String[] parts = data.split(":", 3);
            if (parts.length < 3) {
                answerCallback(callbackId, "Opção inválida");
                return;
            }
            Integer accountId = Integer.valueOf(parts[1]);
            answerCallback(callbackId, "yes".equals(parts[2]) ? "Removendo" : "Cancelado");
            if ("yes".equals(parts[2])) {
                sendReply(chatId, accountService.deleteAccount(accountId));
            } else {
                sendReply(chatId, "Remoção cancelada.");
            }
            return;
        }
        if (data.startsWith("td:")) {
            Integer transactionId = Integer.valueOf(data.substring(3));
            TransactionDTO transaction = findTransaction(transactionId);
            if (transaction == null) {
                answerCallback(callbackId, "Transação não encontrada");
                return;
            }
            answerCallback(callbackId, "Transação selecionada");
            askTransactionRemovalConfirmation(chatId, transaction);
            return;
        }
        if (data.startsWith("tdconfirm:")) {
            String[] parts = data.split(":", 3);
            if (parts.length < 3) {
                answerCallback(callbackId, "Opção inválida");
                return;
            }
            Integer transactionId = Integer.valueOf(parts[1]);
            answerCallback(callbackId, "yes".equals(parts[2]) ? "Removendo" : "Cancelado");
            sendReply(chatId, "yes".equals(parts[2])
                    ? transactionsService.deleteTransaction(transactionId)
                    : "Remoção cancelada.");
            return;
        }
        if (!data.startsWith("tx:")) return;
        String[] parts = data.split(":", 3);
        PendingTransaction pending = parts.length == 3 ? pendingTransactions.remove(parts[1]) : null;
        if (pending == null) {
            answerCallback(callbackId, "Essa escolha expirou. Envie o comando novamente.");
            return;
        }
        try {
            Integer accountId = Integer.valueOf(parts[2]);
            TransactionRegistrationResultDTO result = pending.operation() == OperationTypeEnum.EXPENSE
                    ? transactionsService.registerExpense(1, pending.category(), accountId, pending.amount(), pending.description(), pending.date())
                    : transactionsService.registerIncome(1, pending.category(), accountId, pending.amount(), pending.description(), pending.date());
            answerCallback(callbackId, "Registrado");
            sendReply(chatId, "Registrado. Saldo: " + result.getNewBalance());
        } catch (CategoryNotFoundException ex) {
            answerCallback(callbackId, "Categoria não encontrada");
            sendReply(chatId, "Categoria não encontrada. Use /categorias ou cadastre com /add-categoria NOME.");
        } catch (Exception ex) {
            answerCallback(callbackId, "Não foi possível registrar");
            sendReply(chatId, "Não consegui registrar. Confira categoria e valor.");
        }
    }

    private void askForAccountRemoval(Update update) {
        List<AccountDTO> accounts = accountService.listAllAccounts();
        if (accounts.isEmpty()) {
            sendReply(update.getMessage().getChatId(), "Nenhuma conta cadastrada.");
            return;
        }
        List<List<Map<String, String>>> rows = new ArrayList<>();
        for (AccountDTO account : accounts) {
            rows.add(List.of(Map.of("text", account.getDescription() + " (" + account.getAmount() + ")",
                    "callback_data", "rm:" + account.getAccountId())));
        }
        sendReplyWithKeyboard(update.getMessage().getChatId(), "Escolha a conta para remover:", Map.of("inline_keyboard", rows));
    }

    private void askRemovalConfirmation(Long chatId, Integer accountId, String description) {
        List<List<Map<String, String>>> row = List.of(List.of(
                Map.of("text", "Sim", "callback_data", "rmconfirm:" + accountId + ":yes"),
                Map.of("text", "Não", "callback_data", "rmconfirm:" + accountId + ":no")));
        sendReplyWithKeyboard(chatId, "Remover a conta " + description + "?", Map.of("inline_keyboard", row));
    }

    private void askForTransactionRemoval(Update update) {
        List<TransactionDTO> transactions = transactionsService.listAllTransactions(
                LocalDate.of(2000, 1, 1), LocalDate.now().plusDays(1), null).reversed();
        if (transactions.isEmpty()) {
            sendReply(update.getMessage().getChatId(), "Nenhuma transação cadastrada.");
            return;
        }
        List<List<Map<String, String>>> rows = new ArrayList<>();
        for (TransactionDTO transaction : transactions) {
            String sign = transaction.getOperationType() == OperationTypeEnum.EXPENSE ? "-" : "+";
            rows.add(List.of(Map.of(
                    "text", transaction.getDate() + " | " + transaction.getDescription() + " " + sign + transaction.getAmount(),
                    "callback_data", "td:" + transaction.getId())));
        }
        sendReplyWithKeyboard(update.getMessage().getChatId(), "Escolha a transação para remover:", Map.of("inline_keyboard", rows));
    }

    private TransactionDTO findTransaction(Integer transactionId) {
        return transactionsService.listAllTransactions(LocalDate.of(2000, 1, 1), LocalDate.now().plusDays(1), null).stream()
                .filter(transaction -> transaction.getId().equals(transactionId)).findFirst().orElse(null);
    }

    private void askTransactionRemovalConfirmation(Long chatId, TransactionDTO transaction) {
        List<List<Map<String, String>>> row = List.of(List.of(
                Map.of("text", "Sim", "callback_data", "tdconfirm:" + transaction.getId() + ":yes"),
                Map.of("text", "Não", "callback_data", "tdconfirm:" + transaction.getId() + ":no")));
        sendReplyWithKeyboard(chatId, "Remover " + transaction.getDescription() + " de " + transaction.getDate() + "?", Map.of("inline_keyboard", row));
    }

    private void sendReplyWithKeyboard(Long chatId, String text, Object keyboard) {
        String telegramRequestUrl = telegramUrl + telegramBotToken + "/sendMessage";
        ObjectMapper objectMapper = new ObjectMapper();
        try {
            Map<String, Object> payload = Map.of(
                    "chat_id", chatId.toString(),
                    "text", text,
                    "reply_markup", keyboard);
            String jsonObj = objectMapper.writeValueAsString(payload);
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(telegramRequestUrl))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(jsonObj))
                    .build();
            httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        } catch (IOException | InterruptedException e) {
            Thread.currentThread().interrupt();
            log.error("Failed to send Telegram keyboard", e);
        }
    }

    private void answerCallback(String callbackId, String text) {
        String telegramRequestUrl = telegramUrl + telegramBotToken + "/answerCallbackQuery";
        try {
            String body = new ObjectMapper().writeValueAsString(Map.of("callback_query_id", callbackId, "text", text));
            HttpRequest request = HttpRequest.newBuilder().uri(URI.create(telegramRequestUrl))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(body)).build();
            httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        } catch (IOException | InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public void sendReply(Long chatId, String text){
        String telegramRequestUrl = telegramUrl + telegramBotToken + "/sendMessage";

        ObjectMapper objectMapper = new ObjectMapper();
        SendMessage sendMessage = new SendMessage(chatId.toString(), text);
        String jsonObj = objectMapper.writeValueAsString(sendMessage);

        try{
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(telegramRequestUrl))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(jsonObj))
                    .build();

            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());

            if (response.statusCode() == 200){
                log.info("Telegram send message sent successfully");
            } else {
                log.info("Telegram send message FAILED {} - {}", response.statusCode(), response.body());
            }

        } catch (IOException |InterruptedException e) {
            Thread.currentThread().interrupt();
            log.error("Failed to call Telegram API {}", e.getMessage(), e);
        }

    }

    public void sendPasswordResetCode(Long chatId, String code) {
        sendReply(chatId, "Código para redefinir a senha do Flux: " + code + "\nValidade: 15 minutos.");
    }


    private boolean isCommandToShort(List<String> command, int expectedSize, Update update){
        if (command.size() < expectedSize){
            String errorMessage = "Message doesnt have right size. Expected size for command: " + expectedSize;
            sendReply(update.getMessage().getChatId(), errorMessage);
            return true;
        }
        return false;
    }

    private StringBuilder listAccounts(){
        List<AccountDTO> accountDTOList = accountService.listAllAccounts();
        StringBuilder accountListText = new StringBuilder();
        for (AccountDTO accountDTO : accountDTOList){
            accountListText.append("ID: ")
                    .append(accountDTO.getAccountId())
                    .append(" - ")
                    .append(accountDTO.getDescription())
                    .append(" - ")
                    .append(accountDTO.getAmount())
                    .append("\n");
        }
        return accountListText;
    }

    private StringBuilder listCategories(){
        List<CategoryDTO> categoryDTOList = categoryService.listAllCategories();
        StringBuilder categoryListText = new StringBuilder();
        for (CategoryDTO categoryDTO : categoryDTOList){
            categoryListText.append("ID: ")
                    .append(categoryDTO.getCategoryId())
                    .append(" - ")
                    .append(categoryDTO.getCategoryDescription())
                    .append("\n");
        }
        return categoryListText;
    }
}
